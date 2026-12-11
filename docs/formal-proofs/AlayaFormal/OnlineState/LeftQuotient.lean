module

public import Mathlib.Data.Finset.Basic
public import Mathlib.Data.Finset.Card
public import Mathlib.Data.Finset.Powerset
public import Mathlib.Data.Finset.Sort
public import Mathlib.Data.Fintype.Card
public import Mathlib.Data.Fintype.BigOperators
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Fintype.Prod
public import Mathlib.Data.Fintype.Sum
public import Mathlib.Data.Fintype.Powerset
public import Mathlib.Data.Fintype.Quotient
public import Mathlib.Data.Nat.Choose.Basic
public import Mathlib.Data.Nat.Find
public import Mathlib.SetTheory.Cardinal.Finite
public import Mathlib.Basic.Real.Basic
public import Mathlib.Order.Interval.Finset.Nat
public import Mathlib.Algebra.BigOperators.Group.Finset.Basic
public import Mathlib.Algebra.BigOperators.Ring.Finset
public import Mathlib.Algebra.Order.BigOperators.Group.Finset
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.NormNum
public import Mathlib.Tactic.Ring

@[expose] public section

/-!
# Brzozowski Left-Quotient Online Summaries, Bounded-Horizon Counts, and Stochastic Sufficiency

Formalizes Volume I §3.1 (**Theorem 2(1)–(3)**, Eq. 4.1, and **Corollary 2a**),
Volume III Part I §I.3 (§C.1–§C.2) & §I.6, and Volume IV Counterexamples C17, C19, C20, C30:

1. **Deterministic Observation Systems & Brzozowski Left Quotients**:
   `ObsSystem α S O`, multi-step transitions `steps`, trajectory outputs `traceOut`,
   `leftQuot L u = {v | u ++ v ∈ L}`, and trajectory indistinguishability `indist sys L s₁ s₂`.
2. **Theorem 2(1) (Universal Static Quotient Well-Definedness Dichotomy)**:
   For any nonempty prefix-closed continuation language `L : Set (List α)`, static quotient
   transitions are well-defined across all finite deterministic Boolean observation systems
   `ObsSystem α (Fin n) Bool` if and only if `L = Set.univ` (via shortest-forbidden-word chain
   automata, plus explicit prefix- and suffix-closed Counterexample C17).
3. **Theorem 2(2) (History-Indexed Online Summary Characterization `S-Update`, Separation, and
   Budget-Monotone Admissibility)**:
   - Necessary and sufficient (`↔`) conditions (refinement on `S_u` + cross-layer `S-Update`)
     for deterministic single-step updates and decoders reproducing outputs along `L`, plus
     Counterexample C19 showing refinement alone is insufficient.
   - Canonical left-quotient class summary validity and layerwise coarsestness on each `S_u`.
   - Parity-flip separation between external-history-indexed (`|Q_u| = 1` per layer) and
     self-contained unified online summaries (`|Q| ≥ 2`).
   - Budget-monotone admissibility left-quotient recursion, budget monotonicity, and
     Counterexample C20 when gating depends on remaining budget `b`.
4. **Theorem 2(3) (Exact Bounded-Horizon & Insert-Delete State Counts, Eq. 4.1)**:
   - Complete 3-band indistinguishability characterization and exact equivalence-class count
     `1 + (if h < k then 1 else 0) + ∑ j ∈ Finset.Ico (k - h) k, n.choose j` on `Finset (Fin n)`.
   - Exact `X = Y` separation and `2^n` state count under insert + delete (`Bool × Fin n`).
5. **Corollary 2a (Finite-Horizon Stochastic Continuation Sufficiency with Controller Memory)**:
   Finite-support discrete PMF kernels on extended states `s̃ = (s, m)`, inductive bisimulation
   equivalence family `R_r`, proof that `(s̃₁, s̃₂) ∈ R_r` implies identical visible suffix and
   terminal event distributions over up to `r` steps, and Counterexample C30 showing omitting
   controller memory `m` breaks suffix distribution equality.
-/

namespace AlayaFormal.OnlineState

/-! ## Part 1: Deterministic Observation Systems and Brzozowski Left Quotients -/

/-- Deterministic observation transition system `𝒮 = (S, δ, out)` over input alphabet `α`,
state space `S`, and output alphabet `O`. -/
structure ObsSystem (α S O : Type*) where
  step : S → α → S
  out  : S → O

/-- Multi-step transition `δ*(s, w)` along input word `w : List α`. -/
def ObsSystem.steps {α S O : Type*} (sys : ObsSystem α S O) : S → List α → S
  | s, [] => s
  | s, σ :: w => sys.steps (sys.step s σ) w

/-- Full trajectory output `Tr(s, w) = [out(s), out(δ(s, σ₁)), ..., out(δ*(s, w))]`
of length `w.length + 1`. -/
def ObsSystem.traceOut {α S O : Type*} (sys : ObsSystem α S O) : S → List α → List O
  | s, [] => [sys.out s]
  | s, σ :: w => sys.out s :: sys.traceOut (sys.step s σ) w

export ObsSystem (steps traceOut)

@[simp]
lemma steps_nil {α S O : Type*} (sys : ObsSystem α S O) (s : S) :
    sys.steps s [] = s := rfl

@[simp]
lemma steps_cons {α S O : Type*} (sys : ObsSystem α S O) (s : S) (σ : α) (w : List α) :
    sys.steps s (σ :: w) = sys.steps (sys.step s σ) w := rfl

@[simp]
lemma steps_append {α S O : Type*} (sys : ObsSystem α S O) (s : S) (u v : List α) :
    sys.steps s (u ++ v) = sys.steps (sys.steps s u) v := by
  induction u generalizing s with
  | nil => rfl
  | cons σ u ih => exact ih (sys.step s σ)

@[simp]
lemma traceOut_nil {α S O : Type*} (sys : ObsSystem α S O) (s : S) :
    sys.traceOut s [] = [sys.out s] := rfl

@[simp]
lemma traceOut_cons {α S O : Type*} (sys : ObsSystem α S O) (s : S) (σ : α) (w : List α) :
    sys.traceOut s (σ :: w) = sys.out s :: sys.traceOut (sys.step s σ) w := rfl

lemma traceOut_length {α S O : Type*} (sys : ObsSystem α S O) (s : S) (w : List α) :
    (sys.traceOut s w).length = w.length + 1 := by
  induction w generalizing s with
  | nil => rfl
  | cons σ w ih => simp [ih (sys.step s σ)]

/-- Equal trajectory outputs along `w` imply equal terminal outputs `out(δ*(s₁, w)) = out(δ*(s₂, w))`. -/
lemma out_steps_eq_of_traceOut_eq {α S O : Type*} (sys : ObsSystem α S O)
    {s₁ s₂ : S} {w : List α} (h : sys.traceOut s₁ w = sys.traceOut s₂ w) :
    sys.out (sys.steps s₁ w) = sys.out (sys.steps s₂ w) := by
  induction w generalizing s₁ s₂ with
  | nil =>
      simpa using h
  | cons σ w ih =>
      simp only [traceOut_cons, List.cons.injEq] at h
      exact ih h.2

/-- Brzozowski left quotient `u⁻¹ L = {v | u ++ v ∈ L}`. -/
def leftQuot {α : Type*} (L : Set (List α)) (u : List α) : Set (List α) :=
  {v | u ++ v ∈ L}

@[simp]
lemma mem_leftQuot {α : Type*} (L : Set (List α)) (u v : List α) :
    v ∈ leftQuot L u ↔ u ++ v ∈ L := Iff.rfl

@[simp]
lemma leftQuot_nil {α : Type*} (L : Set (List α)) :
    leftQuot L [] = L := by
  ext v; simp

lemma leftQuot_append {α : Type*} (L : Set (List α)) (u v : List α) :
    leftQuot L (u ++ v) = leftQuot (leftQuot L u) v := by
  ext w; simp [List.append_assoc]

lemma nil_mem_leftQuot_iff {α : Type*} (L : Set (List α)) (u : List α) :
    [] ∈ leftQuot L u ↔ u ∈ L := by
  simp

/-- Trajectory indistinguishability `s₁ ≡_L s₂` over continuation language `L`. -/
def indist {α S O : Type*} (sys : ObsSystem α S O) (L : Set (List α)) (s₁ s₂ : S) : Prop :=
  ∀ w ∈ L, sys.traceOut s₁ w = sys.traceOut s₂ w

lemma indist_refl {α S O : Type*} (sys : ObsSystem α S O) (L : Set (List α)) (s : S) :
    indist sys L s s :=
  fun _ _ ↦ rfl

lemma indist_symm {α S O : Type*} {sys : ObsSystem α S O} {L : Set (List α)} {s₁ s₂ : S}
    (h : indist sys L s₁ s₂) : indist sys L s₂ s₁ :=
  fun w hw ↦ (h w hw).symm

lemma indist_trans {α S O : Type*} {sys : ObsSystem α S O} {L : Set (List α)} {s₁ s₂ s₃ : S}
    (h₁₂ : indist sys L s₁ s₂) (h₂₃ : indist sys L s₂ s₃) : indist sys L s₁ s₃ :=
  fun w hw ↦ (h₁₂ w hw).trans (h₂₃ w hw)

/-- Setoid packaging trajectory indistinguishability `≡_L` on state space `S`. -/
def indistSetoid {α S O : Type*} (sys : ObsSystem α S O) (L : Set (List α)) : Setoid S where
  r := indist sys L
  iseqv := ⟨indist_refl sys L, indist_symm, indist_trans⟩

/-- Larger continuation languages induce finer indistinguishability relations (`L₁ ⊆ L₂`). -/
lemma indist_anti {α S O : Type*} {sys : ObsSystem α S O} {L₁ L₂ : Set (List α)}
    (hsub : L₁ ⊆ L₂) {s₁ s₂ : S} (h : indist sys L₂ s₁ s₂) :
    indist sys L₁ s₁ s₂ :=
  fun w hw ↦ h w (hsub hw)

/-- Single-step Brzozowski shift congruence: `s₁ ≡_{u⁻¹ L} s₂` implies
`δ(s₁, σ) ≡_{(u ++ [σ])⁻¹ L} δ(s₂, σ)`. -/
lemma indist_step_leftQuot {α S O : Type*} {sys : ObsSystem α S O} {L : Set (List α)}
    {u : List α} {s₁ s₂ : S} (h : indist sys (leftQuot L u) s₁ s₂) (σ : α) :
    indist sys (leftQuot L (u ++ [σ])) (sys.step s₁ σ) (sys.step s₂ σ) := by
  intro v hv
  have hσv : σ :: v ∈ leftQuot L u := by
    simpa [mem_leftQuot, List.append_assoc] using hv
  have htr := h (σ :: v) hσv
  simp only [traceOut_cons, List.cons.injEq] at htr
  exact htr.2

/-- Prefix-closedness of a continuation language `L : Set (List α)`. -/
def PrefixClosed {α : Type*} (L : Set (List α)) : Prop :=
  ∀ ⦃u v : List α⦄, u ++ v ∈ L → u ∈ L

/-- Suffix-closedness of a continuation language `L : Set (List α)`. -/
def SuffixClosed {α : Type*} (L : Set (List α)) : Prop :=
  ∀ ⦃u v : List α⦄, u ++ v ∈ L → v ∈ L

/-! ## Part 2: Theorem 2(1) — Universal Static Quotient Well-Definedness Dichotomy -/

section Theorem2Part1

/-- A continuation language `L` admits well-defined static quotient transitions across all finite
deterministic Boolean observation systems `ObsSystem α (Fin n) Bool`. -/
def UniversalStaticQuotientWellDefined {α : Type*} (L : Set (List α)) : Prop :=
  ∀ (n : ℕ) (sys : ObsSystem α (Fin n) Bool) (s₁ s₂ : Fin n) (σ : α),
    indist sys L s₁ s₂ → indist sys L (sys.step s₁ σ) (sys.step s₂ σ)

/-- When `L = Set.univ`, static quotient transitions are well-defined on *every* deterministic
observation system `ObsSystem α S O`. -/
theorem static_quotient_wellDefined_of_univ {α S O : Type*} (sys : ObsSystem α S O)
    {s₁ s₂ : S} (σ : α) (h : indist sys Set.univ s₁ s₂) :
    indist sys Set.univ (sys.step s₁ σ) (sys.step s₂ σ) := by
  intro w _
  have htr := h (σ :: w) trivial
  simp only [traceOut_cons, List.cons.injEq] at htr
  exact htr.2

/-- Shortest forbidden word lemma: for any language `L ≠ Set.univ` containing `[]`, there exists a
minimum-length forbidden word `z = σ₀ :: w₀ ∉ L` such that every strictly shorter word belongs to
`L` (and in particular `w₀ ∈ L`). -/
lemma exists_shortest_forbidden_cons {α : Type*} {L : Set (List α)}
    (hL_nil : [] ∈ L) (hL_ne : L ≠ Set.univ) :
    ∃ (σ₀ : α) (w₀ : List α),
      (σ₀ :: w₀) ∉ L ∧ w₀ ∈ L ∧ ∀ w : List α, w.length < (σ₀ :: w₀).length → w ∈ L := by
  classical
  have hex_forb : ∃ z : List α, z ∉ L := by
    by_contra h
    apply hL_ne
    ext w
    simp only [Set.mem_univ, iff_true]
    exact Classical.byContradiction fun hw ↦ h ⟨w, hw⟩
  have hex_len : ∃ m : ℕ, ∃ z : List α, z.length = m ∧ z ∉ L :=
    let ⟨z₀, hz₀⟩ := hex_forb
    ⟨z₀.length, z₀, rfl, hz₀⟩
  let m := Nat.find hex_len
  rcases Nat.find_spec hex_len with ⟨z, hz_len, hz_not⟩
  cases z with
  | nil => exact False.elim (hz_not hL_nil)
  | cons σ₀ w₀ =>
      have hmin : ∀ w : List α, w.length < (σ₀ :: w₀).length → w ∈ L := by
        intro w hw_lt
        by_contra hw_not
        have hlt_m : w.length < m := by omega
        exact Nat.find_min hex_len hlt_m ⟨w, rfl, hw_not⟩
      exact ⟨σ₀, w₀, hz_not, hmin w₀ (Nat.lt_succ_self w₀.length), hmin⟩

/-- Chain automaton on `Fin (z.length + 2)` recognizing exact prefix `z` at state `z.length`
with absorbing zero-output sink `z.length + 1` (Volume III §C.1). -/
def chainAutomaton {α : Type*} [DecidableEq α] (z : List α) :
    ObsSystem α (Fin (z.length + 2)) Bool where
  step s σ :=
    if h : s.val < z.length then
      if σ = z[s.val]'h then ⟨s.val + 1, by omega⟩ else ⟨z.length + 1, by omega⟩
    else
      ⟨z.length + 1, by omega⟩
  out s := decide (s.val = z.length)

private lemma getElem_append_singleton_head {α : Type*} (pref : List α) (σ : α) (rem : List α) :
    (pref ++ σ :: rem)[pref.length]'(by simp) = σ := by
  induction pref with
  | nil => rfl
  | cons _ _ ih => simp [ih]

private lemma getElem_of_eq_append_cons {α : Type*} {z pref : List α} {σ : α} {rem : List α}
    (hz : z = pref ++ σ :: rem) (hlt : pref.length < z.length) :
    z[pref.length]'hlt = σ := by
  subst hz
  exact getElem_append_singleton_head pref σ rem

@[simp]
private lemma chainAutomaton_step_sink {α : Type*} [DecidableEq α] (z : List α) (σ : α) :
    (chainAutomaton z).step ⟨z.length + 1, by omega⟩ σ = ⟨z.length + 1, by omega⟩ := by
  have hnot : ¬ (z.length + 1 < z.length) := by omega
  simp [chainAutomaton, hnot]

private lemma chainAutomaton_steps_sink {α : Type*} [DecidableEq α] (z w : List α) :
    (chainAutomaton z).steps ⟨z.length + 1, by omega⟩ w = ⟨z.length + 1, by omega⟩ := by
  induction w with
  | nil => rfl
  | cons σ w ih => simp [chainAutomaton_step_sink, ih]

private lemma chainAutomaton_steps_of_eq_append {α : Type*} [DecidableEq α] (z : List α) :
    ∀ (pref w : List α) (hz : z = pref ++ w),
      (chainAutomaton z).steps
        ⟨pref.length, by rw [hz, List.length_append]; omega⟩ w = ⟨z.length, by omega⟩
  | pref, [], hz => by
      have hlen : pref.length = z.length := by simpa using congrArg List.length hz.symm
      ext
      simpa using hlen
  | pref, σ :: w', hz => by
      have hlt : pref.length < z.length := by
        rw [hz, List.length_append]; simp
      have hget : z[pref.length]'hlt = σ := getElem_of_eq_append_cons hz hlt
      have hstep :
          (chainAutomaton z).step ⟨pref.length, by omega⟩ σ =
            ⟨(pref ++ [σ]).length, by rw [hz, List.length_append]; simp⟩ := by
        ext
        simp [chainAutomaton, hlt, hget]
      have hz' : z = (pref ++ [σ]) ++ w' := by
        simpa [List.append_assoc] using hz
      simpa [steps_cons, hstep] using chainAutomaton_steps_of_eq_append z (pref ++ [σ]) w' hz'

private lemma chainAutomaton_prefix_or_traceOut_eq_sink {α : Type*} [DecidableEq α] (z : List α) :
    ∀ (u pref rem : List α) (hz : z = pref ++ rem),
      (∃ v : List α, pref ++ u = z ++ v) ∨
        (chainAutomaton z).traceOut
          ⟨pref.length, by rw [hz, List.length_append]; omega⟩ u =
        (chainAutomaton z).traceOut ⟨z.length + 1, by omega⟩ u := by
  intro u
  induction u with
  | nil =>
      intro pref rem hz
      cases rem with
      | nil =>
          left
          exact ⟨[], by simp [hz]⟩
      | cons τ rem' =>
          right
          have hne : pref.length ≠ z.length := by
            rw [hz, List.length_append]; simp
          simp [chainAutomaton, hne]
  | cons σ u' ih =>
      intro pref rem hz
      cases rem with
      | nil =>
          left
          exact ⟨σ :: u', by simpa using congrArg (· ++ (σ :: u')) hz.symm⟩
      | cons τ rem' =>
          have hlt : pref.length < z.length := by
            rw [hz, List.length_append]; simp
          have hne : pref.length ≠ z.length := Nat.ne_of_lt hlt
          have hget : z[pref.length]'hlt = τ := getElem_of_eq_append_cons hz hlt
          by_cases hστ : σ = τ
          · subst hστ
            have hstep :
                (chainAutomaton z).step ⟨pref.length, by omega⟩ σ =
                  ⟨(pref ++ [σ]).length, by rw [hz, List.length_append]; simp⟩ := by
              ext
              simp [chainAutomaton, hlt, hget]
            have hz' : z = (pref ++ [σ]) ++ rem' := by
              simpa [List.append_assoc] using hz
            rcases ih (pref ++ [σ]) rem' hz' with ⟨v, hv⟩ | htr
            · left
              exact ⟨v, by simpa [List.append_assoc] using hv⟩
            · right
              simp only [traceOut_cons, hstep, chainAutomaton_step_sink, htr]
              simp [chainAutomaton, hne]
          · right
            have hστ' : σ ≠ z[pref.length]'hlt := by simpa [hget] using hστ
            have hstep :
                (chainAutomaton z).step ⟨pref.length, by omega⟩ σ =
                  ⟨z.length + 1, by omega⟩ := by
              ext
              simp [chainAutomaton, hlt, hστ']
            simp only [traceOut_cons, hstep, chainAutomaton_step_sink]
            simp [chainAutomaton, hne]

/-- For any prefix-closed `L` and forbidden word `z = σ₀ :: w₀ ∉ L` with `w₀ ∈ L`,
`chainAutomaton z` witnesses failure of static quotient transition well-definedness. -/
theorem chainAutomaton_breaks_static_quotient {α : Type*} [DecidableEq α]
    {L : Set (List α)} (hL_pref : PrefixClosed L)
    {σ₀ : α} {w₀ : List α} (hz_not : (σ₀ :: w₀) ∉ L) (hw₀ : w₀ ∈ L) :
    let z := σ₀ :: w₀
    let sys := chainAutomaton z
    let q₀ : Fin (z.length + 2) := ⟨0, by omega⟩
    let sink : Fin (z.length + 2) := ⟨z.length + 1, by omega⟩
    indist sys L q₀ sink ∧ ¬ indist sys L (sys.step q₀ σ₀) (sys.step sink σ₀) := by
  set z := σ₀ :: w₀
  set sys := chainAutomaton z
  let q₀ : Fin (z.length + 2) := ⟨0, by omega⟩
  let sink : Fin (z.length + 2) := ⟨z.length + 1, by omega⟩
  refine ⟨?_, ?_⟩
  · intro u hu
    rcases chainAutomaton_prefix_or_traceOut_eq_sink z u [] z rfl with ⟨v, hv⟩ | htr
    · have huv : z ++ v ∈ L := by simpa using hv ▸ hu
      exact False.elim (hz_not (hL_pref huv))
    · exact htr
  · intro hind
    have htr := hind w₀ hw₀
    have hout := out_steps_eq_of_traceOut_eq sys htr
    have hstep_q₀ : sys.step q₀ σ₀ = ⟨([σ₀] : List α).length, by simp [z]⟩ := by
      ext
      simp [sys, chainAutomaton, q₀, z]
    have hreach : sys.steps (sys.step q₀ σ₀) w₀ = ⟨z.length, by omega⟩ := by
      rw [hstep_q₀]
      exact chainAutomaton_steps_of_eq_append z [σ₀] w₀ rfl
    have hsink_reach : sys.steps (sys.step sink σ₀) w₀ = sink := by
      rw [chainAutomaton_step_sink]
      exact chainAutomaton_steps_sink z w₀
    rw [hreach, hsink_reach] at hout
    have htrue : sys.out ⟨z.length, by omega⟩ = true := by simp [sys, chainAutomaton]
    have hfalse : sys.out sink = false := by simp [sys, chainAutomaton, sink]
    rw [htrue, hfalse] at hout
    exact Bool.noConfusion hout

/-- **Theorem 2(1) (Universal Static Quotient Well-Definedness Dichotomy)**:
For any nonempty prefix-closed continuation language `L : Set (List α)` (`[] ∈ L`,
`PrefixClosed L`) over `[DecidableEq α]`, the following are equivalent:
1. Static quotient transitions `indist sys L s₁ s₂ → indist sys L (sys.step s₁ σ) (sys.step s₂ σ)`
   are well-defined across all finite deterministic Boolean observation systems `ObsSystem α (Fin n) Bool`;
2. `L` is closed under left prepending (`∀ σ : α, ∀ w ∈ L, σ :: w ∈ L`);
3. `L = Set.univ`. -/
theorem thm2_1_static_quotient_wellDefined_iff {α : Type*} [DecidableEq α]
    {L : Set (List α)} (hL_nil : [] ∈ L) (hL_pref : PrefixClosed L) :
    (UniversalStaticQuotientWellDefined L ↔ L = Set.univ) ∧
      ((∀ (σ : α) (w : List α), w ∈ L → σ :: w ∈ L) ↔ L = Set.univ) := by
  have h_univ_of_left_closed : (∀ (σ : α) (w : List α), w ∈ L → σ :: w ∈ L) → L = Set.univ := by
    intro hclosed
    ext w
    simp only [Set.mem_univ, iff_true]
    induction w with
    | nil => exact hL_nil
    | cons σ w ih => exact hclosed σ w ih
  refine ⟨⟨?_, ?_⟩, ⟨h_univ_of_left_closed, fun hEq _ _ _ ↦ by simp [hEq]⟩⟩
  · intro huniv
    by_contra hne
    rcases exists_shortest_forbidden_cons hL_nil hne with ⟨σ₀, w₀, hz_not, hw₀, _⟩
    have hcex := chainAutomaton_breaks_static_quotient hL_pref hz_not hw₀
    exact hcex.2 (huniv _ _ _ _ σ₀ hcex.1)
  · rintro rfl _ sys s₁ s₂ σ hind
    exact static_quotient_wellDefined_of_univ sys σ hind

/-- Counterexample C17 continuation language `ℒ = {ε, σ, σ²}` over `Unit`. -/
def c17Lang : Set (List Unit) :=
  {w | w.length ≤ 2}

/-- Counterexample C17 5-state chain+sink automaton (`q₀ → q₁ → q₂ → q₃ ↺` and `p₀ ↺`,
only `out(q₃) = true`). -/
def c17Sys : ObsSystem Unit (Fin 5) Bool where
  step s _ :=
    if h : s.val < 3 then ⟨s.val + 1, by omega⟩ else s
  out s := decide (s.val = 3)

/-- **Counterexample C17**: Even when `L ⊂neq Σ*` is simultaneously nonempty, prefix-closed,
and suffix-closed (`c17Lang = {w | w.length ≤ 2}`), `q₀` (`0`) and `p₀` (`4`) are indistinguishable
on `L`, yet after a single step `Tr(q₁, σ²) = [false, false, true] ≠ [false, false, false] = Tr(p₀, σ²)`. -/
theorem c17_prefix_suffix_closed_counterexample :
    [] ∈ c17Lang ∧
      PrefixClosed c17Lang ∧
      SuffixClosed c17Lang ∧
      c17Lang ≠ Set.univ ∧
      indist c17Sys c17Lang 0 4 ∧
      c17Sys.traceOut (c17Sys.step 0 ()) [(), ()] = [false, false, true] ∧
      c17Sys.traceOut (c17Sys.step 4 ()) [(), ()] = [false, false, false] ∧
      ¬ indist c17Sys c17Lang (c17Sys.step 0 ()) (c17Sys.step 4 ()) := by
  refine ⟨by simp [c17Lang], ?_, ?_, ?_, ?_, rfl, rfl, ?_⟩
  · intro u v huv
    change (u ++ v).length ≤ 2 at huv
    change u.length ≤ 2
    rw [List.length_append] at huv
    omega
  · intro u v huv
    change (u ++ v).length ≤ 2 at huv
    change v.length ≤ 2
    rw [List.length_append] at huv
    omega
  · intro hEq
    have hmem : [(), (), ()] ∈ c17Lang := by simp [hEq]
    simp [c17Lang] at hmem
  · intro w hw
    change w.length ≤ 2 at hw
    rcases w with _ | ⟨⟨⟩, _ | ⟨⟨⟩, _ | ⟨⟨⟩, tl⟩⟩⟩
    · rfl
    · rfl
    · rfl
    · simp only [List.length_cons] at hw
      omega
  · intro hind
    have hmem : [(), ()] ∈ c17Lang := by simp [c17Lang]
    have htr := hind [(), ()] hmem
    have hL : c17Sys.traceOut (c17Sys.step 0 ()) [(), ()] = [false, false, true] := rfl
    have hR : c17Sys.traceOut (c17Sys.step 4 ()) [(), ()] = [false, false, false] := rfl
    rw [hL, hR] at htr
    simp at htr

end Theorem2Part1

/-! ## Part 3: Theorem 2(2) — History-Indexed Online Summaries (`S-Update`), Separation, and Budget Monotonicity -/

section Theorem2Part2

/-- Subset of states `S_u = δ*(S₀, u)` reachable from allowed initial set `S₀` after history `u`. -/
def reachableSet {α S O : Type*} (sys : ObsSystem α S O) (S₀ : Set S) (u : List α) : Set S :=
  {s | ∃ s₀ ∈ S₀, sys.steps s₀ u = s}

lemma mem_reachableSet_nil {α S O : Type*} {sys : ObsSystem α S O} {S₀ : Set S} {s₀ : S}
    (hs₀ : s₀ ∈ S₀) : s₀ ∈ reachableSet sys S₀ [] :=
  ⟨s₀, hs₀, rfl⟩

lemma steps_mem_reachableSet {α S O : Type*} {sys : ObsSystem α S O} {S₀ : Set S} {s₀ : S}
    (hs₀ : s₀ ∈ S₀) (u : List α) : sys.steps s₀ u ∈ reachableSet sys S₀ u :=
  ⟨s₀, hs₀, rfl⟩

lemma step_mem_reachableSet {α S O : Type*} {sys : ObsSystem α S O} {S₀ : Set S} {u : List α}
    {s : S} (hs : s ∈ reachableSet sys S₀ u) (σ : α) :
    sys.step s σ ∈ reachableSet sys S₀ (u ++ [σ]) := by
  rcases hs with ⟨s₀, hs₀, rfl⟩
  exact ⟨s₀, hs₀, by simp⟩

/-- Condition (i) of Theorem 2(2): layerwise information sufficiency (`C_u` refines `≡_{u⁻¹ L}` on `S_u`). -/
def LayerRefinesLeftQuot {α S O : Type*} (sys : ObsSystem α S O) (S₀ : Set S)
    (L : Set (List α)) (Q : List α → Type*)
    (C : ∀ (u : List α), u ∈ L → reachableSet sys S₀ u → Q u) : Prop :=
  ∀ (u : List α) (hu : u ∈ L) (s₁ s₂ : reachableSet sys S₀ u),
    C u hu s₁ = C u hu s₂ → indist sys (leftQuot L u) s₁.1 s₂.1

/-- Condition (ii) of Theorem 2(2) (`S-Update`): cross-layer single-step update congruence. -/
def CrossLayerSUpdate {α S O : Type*} (sys : ObsSystem α S O) (S₀ : Set S)
    (L : Set (List α)) (Q : List α → Type*)
    (C : ∀ (u : List α), u ∈ L → reachableSet sys S₀ u → Q u) : Prop :=
  ∀ (u : List α) (hu : u ∈ L) (σ : α) (huσ : u ++ [σ] ∈ L) (s₁ s₂ : reachableSet sys S₀ u),
    C u hu s₁ = C u hu s₂ →
      C (u ++ [σ]) huσ ⟨sys.step s₁.1 σ, step_mem_reachableSet s₁.2 σ⟩ =
        C (u ++ [σ]) huσ ⟨sys.step s₂.1 σ, step_mem_reachableSet s₂.2 σ⟩

private lemma dite_pos_eq {α : Sort*} {P : Prop} [Decidable P] (hP : P)
    (t : P → α) (e : ¬ P → α) : (if h : P then t h else e h) = t hP := by
  split
  · rfl
  · next hn => exact False.elim (hn hP)

/-- History-indexed online summary mechanism `(U_{u,σ}, g_u)` operating solely on summary codes `Q_u`
without rereading the underlying system state `s`. -/
structure HistorySummaryMech {α : Type*} (O : Type*) (L : Set (List α)) (Q : List α → Type*) where
  update : ∀ (u : List α) (σ : α), u ∈ L → u ++ [σ] ∈ L → Q u → Q (u ++ [σ])
  decode : ∀ (u : List α), u ∈ L → Q u → O

/-- Multi-step online trajectory output generated solely from summary code `q : Q u` along
continuation `v` (`u ++ v ∈ L`) using `mech.update` and `mech.decode` without reading `S`. -/
def HistorySummaryMech.runTrace {α O : Type*} {L : Set (List α)} {Q : List α → Type*}
    (mech : HistorySummaryMech O L Q) (hL_pref : PrefixClosed L) :
    ∀ (u v : List α), u ++ v ∈ L → Q u → List O
  | u, [], huv, q =>
      [mech.decode u (by simpa using huv) q]
  | u, σ :: v, huv, q =>
      let hu : u ∈ L := hL_pref huv
      let huσv : (u ++ [σ]) ++ v ∈ L := by simpa [List.append_assoc] using huv
      let huσ : u ++ [σ] ∈ L := hL_pref huσv
      mech.decode u hu q :: mech.runTrace hL_pref (u ++ [σ]) v huσv (mech.update u σ hu huσ q)

/-- Exact online reproduction contract for `(C, mech)`: `mech.decode` reproduces `sys.out` on every
reachable state `S_u`, and `mech.update` tracks `C_{u ++ [σ]} ∘ δ(·, σ)` along `L`. -/
def ReproducesOnline {α S O : Type*} (sys : ObsSystem α S O) (S₀ : Set S)
    (L : Set (List α)) (Q : List α → Type*)
    (C : ∀ (u : List α), u ∈ L → reachableSet sys S₀ u → Q u)
    (mech : HistorySummaryMech O L Q) : Prop :=
  (∀ (u : List α) (hu : u ∈ L) (s : reachableSet sys S₀ u),
    mech.decode u hu (C u hu s) = sys.out s.1) ∧
  (∀ (u : List α) (hu : u ∈ L) (σ : α) (huσ : u ++ [σ] ∈ L) (s : reachableSet sys S₀ u),
    mech.update u σ hu huσ (C u hu s) =
      C (u ++ [σ]) huσ ⟨sys.step s.1 σ, step_mem_reachableSet s.2 σ⟩)

/-- Any `HistorySummaryMech` satisfying `ReproducesOnline` reproduces full multi-step trajectory
outputs `sys.traceOut s v` from the summary code `C u hu s` alone across all `v ∈ leftQuot L u`
(and in particular from `q₀ = C [] hnil ⟨s₀, ...⟩` across all `s₀ ∈ S₀` and `w ∈ L`). -/
theorem HistorySummaryMech.runTrace_eq_traceOut {α S O : Type*}
    {sys : ObsSystem α S O} {S₀ : Set S} {L : Set (List α)} {Q : List α → Type*}
    {C : ∀ (u : List α), u ∈ L → reachableSet sys S₀ u → Q u}
    {mech : HistorySummaryMech O L Q}
    (hL_pref : PrefixClosed L) (hrep : ReproducesOnline sys S₀ L Q C mech) :
    ∀ (u v : List α) (huv : u ++ v ∈ L) (s : reachableSet sys S₀ u),
      mech.runTrace hL_pref u v huv (C u (hL_pref huv) s) = sys.traceOut s.1 v := by
  intro u v
  induction v generalizing u with
  | nil =>
      intro huv s
      have hu : u ∈ L := by simpa using huv
      simp [HistorySummaryMech.runTrace, hrep.1 u hu s]
  | cons σ v ih =>
      intro huv s
      have hu : u ∈ L := hL_pref huv
      have huσv : (u ++ [σ]) ++ v ∈ L := by simpa [List.append_assoc] using huv
      have huσ : u ++ [σ] ∈ L := hL_pref huσv
      simp only [HistorySummaryMech.runTrace, traceOut_cons, hrep.1 u hu s,
        hrep.2 u hu σ huσ s]
      congr 1
      exact ih (u ++ [σ]) huσv ⟨sys.step s.1 σ, step_mem_reachableSet s.2 σ⟩

/-- **Theorem 2(2a) (Necessary and Sufficient Characterization of History-Indexed Online Summaries)**:
For any nonempty initial set `S₀` and prefix-closed continuation language `L` (`[] ∈ L`),
a history-indexed summary family `(C_u : S_u → Q_u)_{u ∈ L}` admits deterministic single-step
updates `U_{u,σ} : Q_u → Q_{u ++ [σ]}` and decoders `g_u : Q_u → O` reproducing outputs and
transitions along `L` **if and only if** it satisfies both:
(i) `LayerRefinesLeftQuot` (refinement of `≡_{u⁻¹ L}` on each reachable set `S_u`), and
(ii) `CrossLayerSUpdate` (`S-Update`). -/
theorem thm2_2_history_summary_iff {α S O : Type*}
    (sys : ObsSystem α S O) (S₀ : Set S) (hS₀ : S₀.Nonempty)
    (L : Set (List α)) (hL_pref : PrefixClosed L)
    (Q : List α → Type*)
    (C : ∀ (u : List α), u ∈ L → reachableSet sys S₀ u → Q u) :
    (∃ mech : HistorySummaryMech O L Q, ReproducesOnline sys S₀ L Q C mech) ↔
      (LayerRefinesLeftQuot sys S₀ L Q C ∧ CrossLayerSUpdate sys S₀ L Q C) := by
  constructor
  · rintro ⟨mech, hrep⟩
    refine ⟨?_, ?_⟩
    · intro u hu s₁ s₂ hCeq v hv
      have huv : u ++ v ∈ L := hv
      have h₁ := mech.runTrace_eq_traceOut hL_pref hrep u v huv s₁
      have h₂ := mech.runTrace_eq_traceOut hL_pref hrep u v huv s₂
      have hCeq' : C u (hL_pref huv) s₁ = C u (hL_pref huv) s₂ := hCeq
      rw [← h₁, ← h₂, hCeq']
    · intro u hu σ huσ s₁ s₂ hCeq
      rw [← hrep.2 u hu σ huσ s₁, ← hrep.2 u hu σ huσ s₂, hCeq]
  · rintro ⟨href, hupd⟩
    classical
    rcases hS₀ with ⟨s_def, hs_def⟩
    let mech : HistorySummaryMech O L Q := {
      update := fun u σ hu huσ q ↦
        if h : ∃ s : reachableSet sys S₀ u, C u hu s = q then
          let s_rep := Classical.choose h
          C (u ++ [σ]) huσ ⟨sys.step s_rep.1 σ, step_mem_reachableSet s_rep.2 σ⟩
        else
          C (u ++ [σ]) huσ ⟨sys.steps s_def (u ++ [σ]), steps_mem_reachableSet hs_def (u ++ [σ])⟩
      decode := fun u hu q ↦
        if h : ∃ s : reachableSet sys S₀ u, C u hu s = q then
          sys.out (Classical.choose h).1
        else
          sys.out s_def
    }
    refine ⟨mech, ?_, ?_⟩
    · intro u hu s
      have hex : ∃ s' : reachableSet sys S₀ u, C u hu s' = C u hu s := ⟨s, rfl⟩
      dsimp only [mech]
      rw [dite_pos_eq hex]
      have hspec : C u hu (Classical.choose hex) = C u hu s := Classical.choose_spec hex
      have hind := href u hu (Classical.choose hex) s hspec
      have hnil : [] ∈ leftQuot L u := by simpa using hu
      have htr := hind [] hnil
      simpa using htr
    · intro u hu σ huσ s
      have hex : ∃ s' : reachableSet sys S₀ u, C u hu s' = C u hu s := ⟨s, rfl⟩
      dsimp only [mech]
      rw [dite_pos_eq hex]
      have hspec : C u hu (Classical.choose hex) = C u hu s := Classical.choose_spec hex
      exact hupd u hu σ huσ (Classical.choose hex) s hspec

/-- Counterexample C19 observation system: two states `false, true` identically outputting `false`
with identity self-loops. -/
def c19Sys : ObsSystem Unit Bool Bool where
  step s _ := s
  out _ := false

/-- Counterexample C19 encoding family: merges `false` and `true` to `0` at `u = []`,
but splits them into `1` and `2` at `u = [()]`. -/
def c19Summary (u : List Unit) (_ : u ∈ (Set.univ : Set (List Unit)))
    (s : reachableSet c19Sys Set.univ u) : ℕ :=
  if u.isEmpty then 0 else if s.1 then 2 else 1

/-- **Counterexample C19**: Layerwise refinement of `≡_{u⁻¹ L}` alone does NOT imply deterministic
updatability without `S-Update`. -/
theorem c19_refinement_without_sUpdate :
    LayerRefinesLeftQuot c19Sys Set.univ Set.univ (fun _ ↦ ℕ) c19Summary ∧
      ¬ CrossLayerSUpdate c19Sys Set.univ Set.univ (fun _ ↦ ℕ) c19Summary ∧
      ¬ (∃ mech : HistorySummaryMech Bool Set.univ (fun _ ↦ ℕ),
          ReproducesOnline c19Sys Set.univ Set.univ (fun _ ↦ ℕ) c19Summary mech) := by
  have hzero : ∀ (s : Bool) (w : List Unit),
      c19Sys.traceOut s w = List.replicate (w.length + 1) false := by
    intro s w
    induction w generalizing s with
    | nil => rfl
    | cons _ w ih =>
        rw [traceOut_cons]
        change false :: c19Sys.traceOut s w = false :: List.replicate (w.length + 1) false
        rw [ih s]
  have href : LayerRefinesLeftQuot c19Sys Set.univ Set.univ (fun _ ↦ ℕ) c19Summary := by
    intro u _ s₁ s₂ _ w _
    rw [hzero s₁.1 w, hzero s₂.1 w]
  have hnot_upd : ¬ CrossLayerSUpdate c19Sys Set.univ Set.univ (fun _ ↦ ℕ) c19Summary := by
    intro hupd
    let s₁ : reachableSet c19Sys Set.univ [] := ⟨false, mem_reachableSet_nil trivial⟩
    let s₂ : reachableSet c19Sys Set.univ [] := ⟨true, mem_reachableSet_nil trivial⟩
    have h0 : c19Summary [] trivial s₁ = c19Summary [] trivial s₂ := rfl
    have h1 := hupd [] trivial () trivial s₁ s₂ h0
    simp [c19Summary, c19Sys, s₁, s₂] at h1
  refine ⟨href, hnot_upd, ?_⟩
  intro hex
  have hiff := (thm2_2_history_summary_iff c19Sys Set.univ ⟨false, trivial⟩ Set.univ
    (fun _ _ _ ↦ trivial) (fun _ ↦ ℕ) c19Summary).mp hex
  exact hnot_upd hiff.2

/-- Canonical residual-language quotient type `S / ≡_{u⁻¹ L}` at history `u`. -/
abbrev CanonicalLayerQuot {α S O : Type*} (sys : ObsSystem α S O)
    (L : Set (List α)) (u : List α) : Type _ :=
  Quotient (indistSetoid sys (leftQuot L u))

/-- Canonical left-quotient equivalence-class summary `C*_u(s) = [s]_{u⁻¹ L}`. -/
def canonicalSummary {α S O : Type*} (sys : ObsSystem α S O) (S₀ : Set S)
    (L : Set (List α)) (u : List α) (_ : u ∈ L) (s : reachableSet sys S₀ u) :
    CanonicalLayerQuot sys L u :=
  Quotient.mk (indistSetoid sys (leftQuot L u)) s.1

/-- **Theorem 2(2b) (Canonical Left-Quotient Summary Validity and Layerwise Coarsestness)**:
1. `canonicalSummary` satisfies both `LayerRefinesLeftQuot` and `CrossLayerSUpdate` (`S-Update`);
2. `canonicalSummary` is coarsest on every reachable layer `S_u`: any valid history-indexed summary
   `(C_u)_{u ∈ L}` refines `canonicalSummary` on `S_u` (and when `S₀.Nonempty`, `canonicalSummary`
   factors through `C_u` via an explicit layer map `π_u : Q u → CanonicalLayerQuot sys L u`). -/
theorem thm2_2_canonicalSummary_valid_and_coarsest {α S O : Type*}
    (sys : ObsSystem α S O) (S₀ : Set S) (L : Set (List α)) :
    LayerRefinesLeftQuot sys S₀ L (CanonicalLayerQuot sys L)
      (canonicalSummary sys S₀ L) ∧
    CrossLayerSUpdate sys S₀ L (CanonicalLayerQuot sys L)
      (canonicalSummary sys S₀ L) ∧
    (∀ (Q : List α → Type*) (C : ∀ u, u ∈ L → reachableSet sys S₀ u → Q u),
      LayerRefinesLeftQuot sys S₀ L Q C →
      ∀ (u : List α) (hu : u ∈ L) (s₁ s₂ : reachableSet sys S₀ u),
        C u hu s₁ = C u hu s₂ →
          canonicalSummary sys S₀ L u hu s₁ = canonicalSummary sys S₀ L u hu s₂) ∧
    (S₀.Nonempty →
      ∀ (Q : List α → Type*) (C : ∀ u, u ∈ L → reachableSet sys S₀ u → Q u),
        LayerRefinesLeftQuot sys S₀ L Q C →
        ∀ (u : List α) (hu : u ∈ L),
          ∃ π_u : Q u → CanonicalLayerQuot sys L u,
            ∀ s : reachableSet sys S₀ u,
              π_u (C u hu s) = canonicalSummary sys S₀ L u hu s) := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro u hu s₁ s₂ hEq
    exact Quotient.exact hEq
  · intro u hu σ huσ s₁ s₂ hEq
    apply Quotient.sound
    exact indist_step_leftQuot (Quotient.exact hEq) σ
  · intro Q C href u hu s₁ s₂ hCeq
    exact Quotient.sound (href u hu s₁ s₂ hCeq)
  · intro hS₀ Q C href u hu
    classical
    rcases hS₀ with ⟨s_def, hs_def⟩
    refine ⟨fun q ↦
      if h : ∃ s : reachableSet sys S₀ u, C u hu s = q then
        canonicalSummary sys S₀ L u hu (Classical.choose h)
      else
        Quotient.mk (indistSetoid sys (leftQuot L u)) s_def, ?_⟩
    intro s
    have hex : ∃ s' : reachableSet sys S₀ u, C u hu s' = C u hu s := ⟨s, rfl⟩
    dsimp only
    rw [dite_pos_eq hex]
    exact Quotient.sound (href u hu (Classical.choose hex) s (Classical.choose_spec hex))

/-! ### Canonical Reachable Layer Quotient (`ReachableAt t` & `CanonicalReachableLayerQuot`) -/

/-- Indistinguishability `Setoid` restricted directly to the history-reachable subtype
`reachableSet sys S₀ u`. -/
def reachableHistSetoid {α S O : Type*} (sys : ObsSystem α S O) (S₀ : Set S)
    (L : Set (List α)) (u : List α) : Setoid (reachableSet sys S₀ u) where
  r s₁ s₂ := indist sys (leftQuot L u) s₁.1 s₂.1
  iseqv := {
    refl := fun s ↦ indist_refl sys (leftQuot L u) s.1
    symm := fun h ↦ indist_symm h
    trans := fun h₁ h₂ ↦ indist_trans h₁ h₂
  }

/-- Canonical history-reachable quotient `S_u / ≡_{u⁻¹ L}` carrying **no** unreachable equivalence classes. -/
abbrev CanonicalReachableHistQuot {α S O : Type*} (sys : ObsSystem α S O) (S₀ : Set S)
    (L : Set (List α)) (u : List α) : Type _ :=
  Quotient (reachableHistSetoid sys S₀ L u)

/-- Canonical history-reachable summary map `s ↦ [s]_{S_u}`. -/
def canonicalReachableHistSummary {α S O : Type*} (sys : ObsSystem α S O) (S₀ : Set S)
    (L : Set (List α)) (u : List α) (_ : u ∈ L) (s : reachableSet sys S₀ u) :
    CanonicalReachableHistQuot sys S₀ L u :=
  Quotient.mk (reachableHistSetoid sys S₀ L u) s

open Classical in
/-- Carrier cardinality minimality on each history layer `u ∈ L`:
`canonicalReachableHistSummary` satisfies `LayerRefinesLeftQuot` and `CrossLayerSUpdate`, and
its carrier cardinality `Fintype.card (CanonicalReachableHistQuot sys S₀ L u)` is `≤ Fintype.card (Q u)`
for **every** valid history-indexed summary `C`. -/
theorem thm2_2_canonicalReachableHistQuot_valid_and_card_le {α S O : Type*} [Fintype S]
    (sys : ObsSystem α S O) (S₀ : Set S) (L : Set (List α)) :
    LayerRefinesLeftQuot sys S₀ L (CanonicalReachableHistQuot sys S₀ L)
      (canonicalReachableHistSummary sys S₀ L) ∧
    CrossLayerSUpdate sys S₀ L (CanonicalReachableHistQuot sys S₀ L)
      (canonicalReachableHistSummary sys S₀ L) ∧
    (∀ (Q : List α → Type*) [∀ u, Fintype (Q u)]
       (C : ∀ u, u ∈ L → reachableSet sys S₀ u → Q u),
      LayerRefinesLeftQuot sys S₀ L Q C →
      ∀ (u : List α) (_hu : u ∈ L),
        Fintype.card (CanonicalReachableHistQuot sys S₀ L u) ≤ Fintype.card (Q u)) := by
  refine ⟨?_, ?_, ?_⟩
  · intro u _ s₁ s₂ hEq
    exact Quotient.exact hEq
  · intro u _ σ _ s₁ s₂ hEq
    apply Quotient.sound
    exact indist_step_leftQuot (Quotient.exact hEq) σ
  · intro Q _ C href u hu
    let ι : CanonicalReachableHistQuot sys S₀ L u → Q u :=
      fun c ↦ C u hu (Quotient.out c)
    have hinj : Function.Injective ι := by
      intro c₁ c₂ hEq
      have hind : (reachableHistSetoid sys S₀ L u).r (Quotient.out c₁) (Quotient.out c₂) :=
        href u hu (Quotient.out c₁) (Quotient.out c₂) hEq
      rw [← Quotient.out_eq c₁, ← Quotient.out_eq c₂]
      exact Quotient.sound hind
    exact Fintype.card_le_of_injective ι hinj

/-- Time-layered reachable state subtype `ReachableAt sys S₀ L t` at step `t : ℕ`:
concrete states `s : S` reachable from `S₀` along an admissible prefix `u ∈ L` of length `t`. -/
def ReachableAt {α S O : Type*} (sys : ObsSystem α S O) (S₀ : Set S)
    (L : Set (List α)) (t : ℕ) : Type _ :=
  {s : S // ∃ s₀ ∈ S₀, ∃ u ∈ L, u.length = t ∧ sys.steps s₀ u = s}

noncomputable instance {α S O : Type*} [Fintype S] (sys : ObsSystem α S O)
    (S₀ : Set S) (L : Set (List α)) (t : ℕ) : Fintype (ReachableAt sys S₀ L t) := by
  classical
  unfold ReachableAt
  infer_instance

/-- Common admissible residual continuations at layer `t : ℕ`:
`layerResidualLang L t = {v | ∀ u ∈ L, u.length = t → u ++ v ∈ L}`
(equals `Set.univ` when `L = Set.univ`, and `{v | v.length ≤ H - t}` when `L = {w | w.length ≤ H}`). -/
def layerResidualLang {α : Type*} (L : Set (List α)) (t : ℕ) : Set (List α) :=
  {v : List α | ∀ u ∈ L, u.length = t → u ++ v ∈ L}

/-- Indistinguishability `Setoid` defined directly on the reachable subtype `ReachableAt sys S₀ L t`. -/
def reachableAtSetoid {α S O : Type*} (sys : ObsSystem α S O) (S₀ : Set S)
    (L : Set (List α)) (t : ℕ) : Setoid (ReachableAt sys S₀ L t) where
  r s₁ s₂ := indist sys (layerResidualLang L t) s₁.1 s₂.1
  iseqv := {
    refl := fun s ↦ indist_refl sys (layerResidualLang L t) s.1
    symm := fun h ↦ indist_symm h
    trans := fun h₁ h₂ ↦ indist_trans h₁ h₂
  }

/-- Canonical layer quotient constructed directly on `ReachableAt sys S₀ L t`. -/
abbrev CanonicalReachableLayerQuot {α S O : Type*} (sys : ObsSystem α S O) (S₀ : Set S)
    (L : Set (List α)) (t : ℕ) : Type _ :=
  Quotient (reachableAtSetoid sys S₀ L t)

/-- Time-layered deterministic online realization `(encodeInit, update, decode)` with per-layer
state carriers `Q : ℕ → Type*`. -/
structure LayeredDetRealization {α S O : Type*} (sys : ObsSystem α S O)
    (S₀ : Set S) (L : Set (List α)) (Q : ℕ → Type*) where
  encodeInit : ∀ s₀ : S, s₀ ∈ S₀ → Q 0
  update     : ∀ t : ℕ, Q t → α → Q (t + 1)
  decode     : ∀ t : ℕ, Q t → O

/-- Multi-step output trace generated by `R` starting at layer `t` from `q : Q t` along `v`. -/
def LayeredDetRealization.traceFrom {α S O : Type*} {sys : ObsSystem α S O}
    {S₀ : Set S} {L : Set (List α)} {Q : ℕ → Type*}
    (R : LayeredDetRealization sys S₀ L Q) :
    ∀ (t : ℕ), Q t → List α → List O
  | t, q, [] => [R.decode t q]
  | t, q, σ :: v => R.decode t q :: R.traceFrom (t + 1) (R.update t q σ) v

/-- Advances `q : Q t` along `u : List α` to `Q t'` (`t + u.length = t'`). -/
def LayeredDetRealization.reachStateFrom {α S O : Type*} {sys : ObsSystem α S O}
    {S₀ : Set S} {L : Set (List α)} {Q : ℕ → Type*}
    (R : LayeredDetRealization sys S₀ L Q) :
    ∀ (t : ℕ), Q t → (u : List α) → (t' : ℕ) → t + u.length = t' → Q t'
  | t, q, [], t', ht' => by
      have h : t = t' := by simpa using ht'
      subst h
      exact q
  | t, q, σ :: u, t', ht' =>
      R.reachStateFrom (t + 1) (R.update t q σ) u t' (by
        simp only [List.length_cons] at ht'
        omega)

/-- Exact trajectory reproduction contract for a layered deterministic realization `R`. -/
def LayeredDetRealization.Valid {α S O : Type*} {sys : ObsSystem α S O}
    {S₀ : Set S} {L : Set (List α)} {Q : ℕ → Type*}
    (R : LayeredDetRealization sys S₀ L Q) : Prop :=
  ∀ (s₀ : S) (hs₀ : s₀ ∈ S₀), ∀ w ∈ L,
    R.traceFrom 0 (R.encodeInit s₀ hs₀) w = sys.traceOut s₀ w

private lemma traceOut_append_split {α S O : Type*} (sys : ObsSystem α S O)
    (s : S) (u v : List α) :
    ∃ pref : List O, pref.length = u.length ∧
      sys.traceOut s (u ++ v) = pref ++ sys.traceOut (sys.steps s u) v := by
  induction u generalizing s with
  | nil =>
      exact ⟨[], rfl, rfl⟩
  | cons σ u ih =>
      rcases ih (sys.step s σ) with ⟨pref, hlen, hEq⟩
      refine ⟨sys.out s :: pref, by simp [hlen], ?_⟩
      simp [traceOut_cons, steps_cons, hEq]

private lemma traceFrom_append_split {α S O : Type*} {sys : ObsSystem α S O}
    {S₀ : Set S} {L : Set (List α)} {Q : ℕ → Type*}
    (R : LayeredDetRealization sys S₀ L Q) :
    ∀ (t : ℕ) (q : Q t) (u v : List α) (t' : ℕ) (ht' : t + u.length = t'),
      ∃ pref : List O, pref.length = u.length ∧
        R.traceFrom t q (u ++ v) =
          pref ++ R.traceFrom t' (R.reachStateFrom t q u t' ht') v := by
  intro t q u
  induction u generalizing t with
  | nil =>
      intro v t' ht'
      have hEq_t : t = t' := by simpa using ht'
      subst hEq_t
      exact ⟨[], rfl, rfl⟩
  | cons σ u ih =>
      intro v t' ht'
      have ht'_next : (t + 1) + u.length = t' := by
        simp only [List.length_cons] at ht'
        omega
      rcases ih (t + 1) (R.update t q σ) v t' ht'_next with ⟨pref, hlen, hEq⟩
      refine ⟨R.decode t q :: pref, by simp [hlen], ?_⟩
      simp only [List.cons_append, LayeredDetRealization.traceFrom,
        LayeredDetRealization.reachStateFrom, hEq]

open Classical in
/-- **Theorem 2(2b') (Canonical Reachable Layer Quotient Carrier Cardinality Minimality)**:
For every finite state space `S`, layer `t : ℕ`, and **any** valid layered deterministic realization
`R : LayeredDetRealization sys S₀ L Q` (`R.Valid`) with finite carrier `Q t`, the carrier cardinality
of `CanonicalReachableLayerQuot sys S₀ L t` itself satisfies
`Fintype.card (CanonicalReachableLayerQuot sys S₀ L t) ≤ Fintype.card (Q t)`. -/
theorem thm2_2_canonicalReachableLayerQuot_card_le {α S O : Type*} [Fintype S]
    (sys : ObsSystem α S O) (S₀ : Set S) (L : Set (List α))
    (Q : ℕ → Type*) (t : ℕ) [Fintype (Q t)]
    (R : LayeredDetRealization sys S₀ L Q) (hvalid : R.Valid) :
    Fintype.card (CanonicalReachableLayerQuot sys S₀ L t) ≤ Fintype.card (Q t) := by
  let ι : CanonicalReachableLayerQuot sys S₀ L t → Q t := fun c ↦
    let s : ReachableAt sys S₀ L t := Quotient.out c
    let s₀ : S := Classical.choose s.2
    let hs₀_spec := Classical.choose_spec s.2
    let hs₀ : s₀ ∈ S₀ := hs₀_spec.1
    let u : List α := Classical.choose hs₀_spec.2
    let hu_spec := Classical.choose_spec hs₀_spec.2
    let hu_len : u.length = t := hu_spec.2.1
    R.reachStateFrom 0 (R.encodeInit s₀ hs₀) u t (by omega)
  have htrace_quot : ∀ (c : CanonicalReachableLayerQuot sys S₀ L t),
      ∀ v ∈ layerResidualLang L t,
        R.traceFrom t (ι c) v = sys.traceOut (Quotient.out c).1 v := by
    intro c v hv
    set s : ReachableAt sys S₀ L t := Quotient.out c
    set s₀ : S := Classical.choose s.2
    set hs₀_spec := Classical.choose_spec s.2
    set hs₀ : s₀ ∈ S₀ := hs₀_spec.1
    set u : List α := Classical.choose hs₀_spec.2
    set hu_spec := Classical.choose_spec hs₀_spec.2
    have hu_mem : u ∈ L := hu_spec.1
    have hu_len : u.length = t := hu_spec.2.1
    have hsteps : sys.steps s₀ u = s.1 := hu_spec.2.2
    have huv : u ++ v ∈ L := hv u hu_mem hu_len
    have hfull := hvalid s₀ hs₀ (u ++ v) huv
    rcases traceFrom_append_split R 0 (R.encodeInit s₀ hs₀) u v t (by omega) with
      ⟨prefR, hlenR, hsplitR⟩
    rcases traceOut_append_split sys s₀ u v with ⟨prefS, hlenS, hsplitS⟩
    rw [hsplitR, hsplitS, hsteps] at hfull
    exact (List.append_inj hfull (hlenR.trans hlenS.symm)).2
  have hinj : Function.Injective ι := by
    intro c₁ c₂ hEq
    have hind : (reachableAtSetoid sys S₀ L t).r (Quotient.out c₁) (Quotient.out c₂) := by
      intro v hv
      rw [← htrace_quot c₁ v hv, ← htrace_quot c₂ v hv, hEq]
    rw [← Quotient.out_eq c₁, ← Quotient.out_eq c₂]
    exact Quotient.sound hind
  exact Fintype.card_le_of_injective ι hinj

open Classical in
/-- Achievability of `CanonicalReachableLayerQuot` over `Set.univ`: `CanonicalReachableLayerQuot`
itself forms a valid `LayeredDetRealization` via `Quotient.lift`, proving its carrier cardinality
`Fintype.card (CanonicalReachableLayerQuot sys S₀ Set.univ t)` is the **exact minimum** per-layer
state count at every step `t : ℕ`! -/
theorem thm2_2_canonicalReachableLayerQuot_achievable_univ {α S O : Type*}
    (sys : ObsSystem α S O) (S₀ : Set S) :
    ∃ R : LayeredDetRealization sys S₀ Set.univ (CanonicalReachableLayerQuot sys S₀ Set.univ),
      R.Valid := by
  let step_reach : ∀ {t : ℕ} (s : ReachableAt sys S₀ Set.univ t) (σ : α),
      ReachableAt sys S₀ Set.univ (t + 1) := fun {t} s σ ↦
    ⟨sys.step s.1 σ, by
      rcases s.2 with ⟨s₀, hs₀, u, _, hu_len, hsteps⟩
      exact ⟨s₀, hs₀, u ++ [σ], trivial, by rw [List.length_append, hu_len]; rfl,
        by rw [steps_append, hsteps]; rfl⟩⟩
  let R : LayeredDetRealization sys S₀ Set.univ (CanonicalReachableLayerQuot sys S₀ Set.univ) := {
    encodeInit := fun s₀ hs₀ ↦
      Quotient.mk (reachableAtSetoid sys S₀ Set.univ 0)
        ⟨s₀, ⟨s₀, hs₀, [], trivial, rfl, rfl⟩⟩
    update := fun t c σ ↦
      Quotient.lift
        (fun s : ReachableAt sys S₀ Set.univ t ↦
          Quotient.mk (reachableAtSetoid sys S₀ Set.univ (t + 1)) (step_reach s σ))
        (fun s₁ s₂ h ↦ Quotient.sound fun v _ ↦ by
          have htr := h (σ :: v) (fun _ _ _ ↦ trivial)
          simp only [traceOut_cons, List.cons.injEq] at htr
          exact htr.2)
        c
    decode := fun t c ↦
      Quotient.lift
        (fun s : ReachableAt sys S₀ Set.univ t ↦ sys.out s.1)
        (fun s₁ s₂ h ↦ by
          have htr := h [] (fun _ _ _ ↦ trivial)
          simpa using htr)
        c
  }
  refine ⟨R, ?_⟩
  have hrun : ∀ (t : ℕ) (s : ReachableAt sys S₀ Set.univ t) (v : List α),
      R.traceFrom t (Quotient.mk (reachableAtSetoid sys S₀ Set.univ t) s) v =
        sys.traceOut s.1 v := by
    intro t s v
    induction v generalizing t with
    | nil => rfl
    | cons σ v ih =>
      simp only [LayeredDetRealization.traceFrom, traceOut_cons]
      congr 1
      exact ih (t + 1) (step_reach s σ)
  intro s₀ hs₀ w _
  exact hrun 0 ⟨s₀, ⟨s₀, hs₀, [], trivial, rfl, rfl⟩⟩ w

/-- Bounded-horizon (`0 ≤ t ≤ H`) layered deterministic realization on `{w : List α | w.length ≤ H}`. -/
structure BoundedLayeredDetRealization {α S O : Type*} (sys : ObsSystem α S O)
    (S₀ : Set S) (H : ℕ) (Q : Fin (H + 1) → Type*) where
  encodeInit : ∀ s₀ : S, s₀ ∈ S₀ → Q 0
  update     : ∀ t : Fin H, Q t.castSucc → α → Q t.succ
  decode     : ∀ t : Fin (H + 1), Q t → O

/-- Multi-step bounded-horizon trace from layer `t` (`t + v.length ≤ H`). -/
def BoundedLayeredDetRealization.traceFrom {α S O : Type*} {sys : ObsSystem α S O}
    {S₀ : Set S} {H : ℕ} {Q : Fin (H + 1) → Type*}
    (R : BoundedLayeredDetRealization sys S₀ H Q) :
    ∀ (t : ℕ) (ht : t ≤ H), Q ⟨t, Nat.lt_succ_of_le ht⟩ →
      ∀ (v : List α), t + v.length ≤ H → List O
  | t, ht, q, [], _ =>
      [R.decode ⟨t, Nat.lt_succ_of_le ht⟩ q]
  | t, _, q, σ :: v, htv =>
      have ht_lt : t < H := by simp only [List.length_cons] at htv; omega
      have ht1_le : t + 1 ≤ H := ht_lt
      have htv' : (t + 1) + v.length ≤ H := by simp only [List.length_cons] at htv; omega
      R.decode ⟨t, Nat.lt_succ_of_lt ht_lt⟩ q ::
        R.traceFrom (t + 1) ht1_le (R.update ⟨t, ht_lt⟩ q σ) v htv'

/-- Exact bounded-horizon trajectory reproduction contract on `{w : List α | w.length ≤ H}`. -/
def BoundedLayeredDetRealization.Valid {α S O : Type*} {sys : ObsSystem α S O}
    {S₀ : Set S} {H : ℕ} {Q : Fin (H + 1) → Type*}
    (R : BoundedLayeredDetRealization sys S₀ H Q) : Prop :=
  ∀ (s₀ : S) (hs₀ : s₀ ∈ S₀) (w : List α) (hw : w.length ≤ H),
    R.traceFrom 0 (Nat.zero_le H) (R.encodeInit s₀ hs₀) w (by simpa using hw) =
      sys.traceOut s₀ w

open Classical in
/-- Exact bounded-horizon carrier cardinality minimality and achievability of
`CanonicalReachableLayerQuot` on `{w : List α | w.length ≤ H}`:
1. `fun t : Fin (H + 1) ↦ CanonicalReachableLayerQuot sys S₀ {w | w.length ≤ H} t.val` forms a
   valid `BoundedLayeredDetRealization` over horizon `H`;
2. Every valid `BoundedLayeredDetRealization sys S₀ H Q` satisfies
   `Fintype.card (CanonicalReachableLayerQuot sys S₀ {w | w.length ≤ H} t.val) ≤ Fintype.card (Q t)`
   at every layer `t : Fin (H + 1)`. -/
theorem thm2_2_canonicalReachableLayerQuot_bounded_optimal {α S O : Type*} [Fintype S]
    (sys : ObsSystem α S O) (S₀ : Set S) (H : ℕ) :
    let L_H : Set (List α) := {w | w.length ≤ H}
    (∃ R_canon : BoundedLayeredDetRealization sys S₀ H
        (fun t : Fin (H + 1) ↦ CanonicalReachableLayerQuot sys S₀ L_H t.val),
      R_canon.Valid) ∧
    (∀ (Q : Fin (H + 1) → Type*) (t : Fin (H + 1)) [Fintype (Q t)]
       (R : BoundedLayeredDetRealization sys S₀ H Q),
      R.Valid →
      Fintype.card (CanonicalReachableLayerQuot sys S₀ L_H t.val) ≤ Fintype.card (Q t)) := by
  intro L_H
  let step_reach : ∀ (t : Fin H) (s : ReachableAt sys S₀ L_H t.val) (σ : α),
      ReachableAt sys S₀ L_H (t.val + 1) := fun t s σ ↦
    ⟨sys.step s.1 σ, by
      rcases s.2 with ⟨s₀, hs₀, u, _, hu_len, hsteps⟩
      have huσ_len : (u ++ [σ]).length = t.val + 1 := by
        rw [List.length_append, hu_len]; rfl
      have huσ_mem : u ++ [σ] ∈ L_H := by
        change (u ++ [σ]).length ≤ H
        linarith [t.isLt]
      exact ⟨s₀, hs₀, u ++ [σ], huσ_mem, huσ_len, by rw [steps_append, hsteps]; rfl⟩⟩
  refine ⟨?_, ?_⟩
  · let R_canon : BoundedLayeredDetRealization sys S₀ H
        (fun t : Fin (H + 1) ↦ CanonicalReachableLayerQuot sys S₀ L_H t.val) := {
      encodeInit := fun s₀ hs₀ ↦
        Quotient.mk (reachableAtSetoid sys S₀ L_H 0)
          ⟨s₀, ⟨s₀, hs₀, [], Nat.zero_le H, rfl, rfl⟩⟩
      update := fun t c σ ↦
        Quotient.lift
          (fun s : ReachableAt sys S₀ L_H t.val ↦
            Quotient.mk (reachableAtSetoid sys S₀ L_H (t.val + 1)) (step_reach t s σ))
          (fun s₁ s₂ h ↦ Quotient.sound fun v hv ↦ by
            rcases s₁.2 with ⟨_, _, u₁, _, hu₁_len, _⟩
            have hu₁σ_len : (u₁ ++ [σ]).length = t.val + 1 := by
              rw [List.length_append, hu₁_len]; rfl
            have hu₁σ_mem : u₁ ++ [σ] ∈ L_H := by
              change (u₁ ++ [σ]).length ≤ H
              linarith [t.isLt]
            have hv_len : (t.val + 1) + v.length ≤ H := by
              have huv := hv (u₁ ++ [σ]) hu₁σ_mem hu₁σ_len
              change ((u₁ ++ [σ]) ++ v).length ≤ H at huv
              rw [List.length_append, hu₁σ_len] at huv
              exact huv
            have hσv : (σ :: v) ∈ layerResidualLang L_H t.val := by
              intro u _ hu_len
              change (u ++ (σ :: v)).length ≤ H
              rw [List.length_append, List.length_cons, hu_len]
              omega
            have htr := h (σ :: v) hσv
            simp only [traceOut_cons, List.cons.injEq] at htr
            exact htr.2)
          c
      decode := fun t c ↦
        Quotient.lift
          (fun s : ReachableAt sys S₀ L_H t.val ↦ sys.out s.1)
          (fun s₁ s₂ h ↦ by
            have hnil : ([] : List α) ∈ layerResidualLang L_H t.val := by
              intro u hu_mem _
              simpa using hu_mem
            have htr := h [] hnil
            simpa using htr)
          c
    }
    refine ⟨R_canon, ?_⟩
    have hrun : ∀ (v : List α) (t : ℕ) (ht : t ≤ H)
        (s : ReachableAt sys S₀ L_H t) (htv : t + v.length ≤ H),
        R_canon.traceFrom t ht
          (Quotient.mk (reachableAtSetoid sys S₀ L_H t) s) v htv =
        sys.traceOut s.1 v := by
      intro v
      induction v with
      | nil => intros; rfl
      | cons σ v ih =>
        intro t ht s htv
        have ht_lt : t < H := by simp only [List.length_cons] at htv; omega
        simp only [BoundedLayeredDetRealization.traceFrom, traceOut_cons]
        congr 1
        exact ih (t + 1) ht_lt (step_reach ⟨t, ht_lt⟩ s σ)
          (by simp only [List.length_cons] at htv; omega)
    intro s₀ hs₀ w hw
    exact hrun w 0 (Nat.zero_le H) ⟨s₀, ⟨s₀, hs₀, [], Nat.zero_le H, rfl, rfl⟩⟩
      (by simpa using hw)
  · intro Q t _ R hvalid
    -- Advance `R` along any word `u` of length `t.val ≤ H`
    let advance : ∀ (k : ℕ) (hk : k ≤ H), Q ⟨k, Nat.lt_succ_of_le hk⟩ →
        ∀ (u : List α) (t' : ℕ) (ht' : t' ≤ H), k + u.length = t' →
          Q ⟨t', Nat.lt_succ_of_le ht'⟩ := by
      intro k hk q u
      induction u generalizing k with
      | nil =>
        intro t' ht' heq
        have hk_eq : k = t' := by simpa using heq
        subst hk_eq
        exact q
      | cons σ u ih =>
        intro t' ht' heq
        have hk_lt : k < H := by simp only [List.length_cons] at heq; omega
        exact ih (k + 1) hk_lt (R.update ⟨k, hk_lt⟩ q σ) t' ht'
          (by simp only [List.length_cons] at heq; omega)
    have hsplit : ∀ (u : List α) (k : ℕ) (hk : k ≤ H) (q : Q ⟨k, Nat.lt_succ_of_le hk⟩)
        (v : List α) (t' : ℕ) (ht' : t' ≤ H) (heq : k + u.length = t')
        (huv : k + (u ++ v).length ≤ H),
        ∃ pref : List O, pref.length = u.length ∧
          R.traceFrom k hk q (u ++ v) huv =
            pref ++ R.traceFrom t' ht' (advance k hk q u t' ht' heq) v
              (by rw [List.length_append] at huv; omega) := by
      intro u
      induction u with
      | nil =>
        intro k hk q v t' ht' heq huv
        have hk_eq : k = t' := by simpa using heq
        subst hk_eq
        exact ⟨[], rfl, rfl⟩
      | cons σ u ih =>
        intro k hk q v t' ht' heq huv
        have hk_lt : k < H := by simp only [List.length_cons] at heq; omega
        have heq' : (k + 1) + u.length = t' := by
          simp only [List.length_cons] at heq; omega
        have huv' : (k + 1) + (u ++ v).length ≤ H := by
          simp only [List.cons_append, List.length_cons] at huv; omega
        rcases ih (k + 1) hk_lt (R.update ⟨k, hk_lt⟩ q σ) v t' ht' heq' huv' with
          ⟨pref, hlen, htr⟩
        refine ⟨R.decode ⟨k, Nat.lt_succ_of_le hk⟩ q :: pref, by simp [hlen], ?_⟩
        simp only [List.cons_append, BoundedLayeredDetRealization.traceFrom, htr]
        rfl
    have ht_le : t.val ≤ H := Nat.le_of_lt_succ t.isLt
    have ht_eq : (⟨t.val, Nat.lt_succ_of_le ht_le⟩ : Fin (H + 1)) = t := Fin.ext rfl
    let ι : CanonicalReachableLayerQuot sys S₀ L_H t.val → Q t := fun c ↦
      let s := Quotient.out c
      let s₀ := Classical.choose s.2
      let hs₀_spec := Classical.choose_spec s.2
      let u := Classical.choose hs₀_spec.2
      let hu_spec := Classical.choose_spec hs₀_spec.2
      ht_eq ▸ advance 0 (Nat.zero_le H) (R.encodeInit s₀ hs₀_spec.1) u t.val ht_le
        (by simpa using hu_spec.2.1)
    have htrace_quot : ∀ (c : CanonicalReachableLayerQuot sys S₀ L_H t.val)
        (v : List α) (hv : v ∈ layerResidualLang L_H t.val),
        ∃ htv : t.val + v.length ≤ H,
          R.traceFrom t.val ht_le (ht_eq.symm ▸ ι c) v htv =
            sys.traceOut (Quotient.out c).1 v := by
      intro c v hv
      set s := Quotient.out c
      set s₀ := Classical.choose s.2
      set hs₀_spec := Classical.choose_spec s.2
      set u := Classical.choose hs₀_spec.2
      set hu_spec := Classical.choose_spec hs₀_spec.2
      have hu_mem : u ∈ L_H := hu_spec.1
      have hu_len : u.length = t.val := hu_spec.2.1
      have hsteps : sys.steps s₀ u = s.1 := hu_spec.2.2
      have huv_mem : u ++ v ∈ L_H := hv u hu_mem hu_len
      have huv_len : (u ++ v).length ≤ H := huv_mem
      have htv : t.val + v.length ≤ H := by
        rw [List.length_append, hu_len] at huv_len; exact huv_len
      refine ⟨htv, ?_⟩
      have hfull := hvalid s₀ hs₀_spec.1 (u ++ v) huv_len
      rcases hsplit u 0 (Nat.zero_le H) (R.encodeInit s₀ hs₀_spec.1) v t.val ht_le
          (by simpa using hu_len) (by simpa using huv_len) with ⟨prefR, hlenR, hsplitR⟩
      rcases traceOut_append_split sys s₀ u v with ⟨prefS, hlenS, hsplitS⟩
      rw [hsplitR, hsplitS, hsteps] at hfull
      have htail := (List.append_inj hfull (hlenR.trans hlenS.symm)).2
      have hcast : ht_eq.symm ▸ ι c =
          advance 0 (Nat.zero_le H) (R.encodeInit s₀ hs₀_spec.1) u t.val ht_le
            (by simpa using hu_len) := by
        dsimp [ι]
      rw [hcast]
      exact htail
    have hinj : Function.Injective ι := by
      intro c₁ c₂ hEq
      have hind : (reachableAtSetoid sys S₀ L_H t.val).r (Quotient.out c₁) (Quotient.out c₂) := by
        intro v hv
        rcases htrace_quot c₁ v hv with ⟨htv₁, h₁⟩
        rcases htrace_quot c₂ v hv with ⟨_, h₂⟩
        rw [← h₁, ← h₂, hEq]
      rw [← Quotient.out_eq c₁, ← Quotient.out_eq c₂]
      exact Quotient.sound hind
    exact Fintype.card_le_of_injective ι hinj

/-- Two-letter alphabet `{a, b}` for the parity-flip separation machine (`a` flips, `b` holds). -/
inductive ParitySym : Type
  | a : ParitySym
  | b : ParitySym
  deriving DecidableEq

instance : Fintype ParitySym where
  elems := {.a, .b}
  complete x := by cases x <;> simp

/-- Parity-flip observation system on `Bool`: `a` flips state parity, `b` preserves state parity,
and `out = id`. -/
def parityFlipSys : ObsSystem ParitySym Bool Bool where
  step s σ :=
    match σ with
    | .a => !s
    | .b => s
  out s := s

/-- Self-contained unified online summary `(encodeInit, update, decode)` whose update `Q → α → Q`
and decoder `Q → O` cannot inspect the external history string `u`. -/
structure UnifiedOnlineSummary {α S O : Type*} (sys : ObsSystem α S O)
    (S₀ : Set S) (L : Set (List α)) (Q : Type*) where
  encodeInit : S → Q
  update     : Q → α → Q
  decode     : Q → O

/-- Unified online trajectory output produced from initial summary code `q : Q` along `w`. -/
def UnifiedOnlineSummary.runTrace {α S O Q : Type*} {sys : ObsSystem α S O}
    {S₀ : Set S} {L : Set (List α)} (summary : UnifiedOnlineSummary sys S₀ L Q) :
    Q → List α → List O
  | q, [] => [summary.decode q]
  | q, σ :: w => summary.decode q :: summary.runTrace (summary.update q σ) w

/-- Validity of a self-contained unified online summary across all `s₀ ∈ S₀` and `w ∈ L`. -/
def UnifiedOnlineSummary.Valid {α S O Q : Type*} {sys : ObsSystem α S O}
    {S₀ : Set S} {L : Set (List α)} (summary : UnifiedOnlineSummary sys S₀ L Q) : Prop :=
  ∀ s₀ ∈ S₀, ∀ w ∈ L, summary.runTrace (summary.encodeInit s₀) w = sys.traceOut s₀ w

/-- **Theorem 2(2c) (Parity-Flip Separation: External-History-Indexed vs. Self-Contained Summaries)**:
On `parityFlipSys` with singleton initial set `S₀ = {false}` and `L = Set.univ`:
1. Every reachable set `S_u` is a singleton, so there exists a valid external-history-indexed
   summary family with `Q_u = Unit` (`|Q_u| = 1` at *every* layer `u`);
2. Every valid self-contained unified online summary over a finite code space `Q` satisfies
   `2 ≤ Fintype.card Q` (and `2` is tight via `Q = Bool`). -/
theorem thm2_2_parityFlip_external_vs_unified_separation :
    (∃ (C : ∀ u : List ParitySym, u ∈ (Set.univ : Set (List ParitySym)) →
          reachableSet parityFlipSys {false} u → Unit)
       (mech : HistorySummaryMech Bool (Set.univ : Set (List ParitySym)) (fun _ ↦ Unit)),
        Fintype.card Unit = 1 ∧
        ReproducesOnline parityFlipSys {false} Set.univ (fun _ ↦ Unit) C mech) ∧
    (∀ (Q : Type*) [Fintype Q]
       (summary : UnifiedOnlineSummary parityFlipSys {false} Set.univ Q),
        summary.Valid → 2 ≤ Fintype.card Q) ∧
    (∃ summary : UnifiedOnlineSummary parityFlipSys {false} Set.univ Bool,
        Fintype.card Bool = 2 ∧ summary.Valid) := by
  refine ⟨?_, ?_, ?_⟩
  · let C : ∀ u : List ParitySym, u ∈ (Set.univ : Set (List ParitySym)) →
        reachableSet parityFlipSys {false} u → Unit := fun _ _ _ ↦ ()
    let mech : HistorySummaryMech Bool (Set.univ : Set (List ParitySym)) (fun _ ↦ Unit) := {
      update := fun _ _ _ _ _ ↦ ()
      decode := fun u _ _ ↦ parityFlipSys.out (parityFlipSys.steps false u)
    }
    refine ⟨C, mech, Fintype.card_unit, ?_, ?_⟩
    · intro u _ s
      rcases s.2 with ⟨s₀, hs₀, hsteps⟩
      rw [Set.mem_singleton_iff.mp hs₀] at hsteps
      simp [mech, hsteps]
    · intro _ _ _ _ _; rfl
  · intro Q _ summary hvalid
    have ha := hvalid false (Set.mem_singleton false) [.a] trivial
    have hb := hvalid false (Set.mem_singleton false) [.b] trivial
    simp only [UnifiedOnlineSummary.runTrace, parityFlipSys, traceOut_cons, traceOut_nil,
      List.cons.injEq, and_true] at ha hb
    have hne : summary.update (summary.encodeInit false) .a ≠
        summary.update (summary.encodeInit false) .b := by
      intro hEq
      have : true = false := ha.2.symm.trans (hEq ▸ hb.2)
      exact Bool.noConfusion this
    exact Fintype.one_lt_card_iff.mpr
      ⟨summary.update (summary.encodeInit false) .a,
       summary.update (summary.encodeInit false) .b, hne⟩
  · let summary : UnifiedOnlineSummary parityFlipSys {false} Set.univ Bool := {
      encodeInit := id
      update := parityFlipSys.step
      decode := parityFlipSys.out
    }
    refine ⟨summary, Fintype.card_bool, ?_⟩
    intro s₀ _ w _
    have hrun : ∀ (s : Bool) (v : List ParitySym),
        summary.runTrace s v = parityFlipSys.traceOut s v := by
      intro s v
      induction v generalizing s with
      | nil => rfl
      | cons σ v ih => simp [UnifiedOnlineSummary.runTrace, summary, ih]
    exact hrun s₀ w

/-- Multi-dimensional budget-monotone admissibility model (`d(P, ξ, σ) ∈ ℚ_{\ge 0}^ι`,
`Σ_ok(P, ξ)`, `ΔP(P, ξ, σ)`, `τ_ξ(P, ξ, σ)` all independent of remaining vector budget `b`). -/
structure BudgetMonotoneModel (α Comp Ξ ι : Type*) where
  cost        : Set Comp → Ξ → α → (ι → ℚ)
  cost_nonneg : ∀ (P : Set Comp) (ξ : Ξ) (σ : α) (i : ι), 0 ≤ cost P ξ σ i
  admLabels   : Set Comp → Ξ → Set α
  deltaP      : Set Comp → Ξ → α → Set Comp
  nextXi      : Set Comp → Ξ → α → Ξ

/-- Single-step admissibility predicate at `(b, P, ξ)`: `σ ∈ Σ_ok(P, ξ) ∧ d(P, ξ, σ) ≤ b`. -/
def BudgetMonotoneModel.stepAdmissible {α Comp Ξ ι : Type*}
    (model : BudgetMonotoneModel α Comp Ξ ι) (b : ι → ℚ) (P : Set Comp) (ξ : Ξ) (σ : α) : Prop :=
  σ ∈ model.admLabels P ξ ∧ model.cost P ξ σ ≤ b

/-- Predicate testing whether a continuation word `w : List α` is admissible throughout from
initial configuration `(b, P, ξ)` without ever entering rejection `⊥_adm`. -/
def BudgetMonotoneModel.admissibleWord {α Comp Ξ ι : Type*}
    (model : BudgetMonotoneModel α Comp Ξ ι) :
    (ι → ℚ) → Set Comp → Ξ → List α → Prop
  | _, _, _, [] => True
  | b, P, ξ, σ :: w =>
      model.stepAdmissible b P ξ σ ∧
        model.admissibleWord (b - model.cost P ξ σ) (P ∪ model.deltaP P ξ σ) (model.nextXi P ξ σ) w

/-- Admissible continuation language `ℒ(b, P, ξ)` of `model`. -/
def BudgetMonotoneModel.admissibleLang {α Comp Ξ ι : Type*}
    (model : BudgetMonotoneModel α Comp Ξ ι) (b : ι → ℚ) (P : Set Comp) (ξ : Ξ) :
    Set (List α) :=
  {w | model.admissibleWord b P ξ w}

lemma BudgetMonotoneModel.nil_mem_admissibleLang {α Comp Ξ ι : Type*}
    (model : BudgetMonotoneModel α Comp Ξ ι) (b : ι → ℚ) (P : Set Comp) (ξ : Ξ) :
    [] ∈ model.admissibleLang b P ξ :=
  trivial

lemma BudgetMonotoneModel.prefixClosed_admissibleLang {α Comp Ξ ι : Type*}
    (model : BudgetMonotoneModel α Comp Ξ ι) (b : ι → ℚ) (P : Set Comp) (ξ : Ξ) :
    PrefixClosed (model.admissibleLang b P ξ) := by
  intro u v huv
  induction u generalizing b P ξ with
  | nil => trivial
  | cons σ u ih =>
      exact ⟨huv.1, ih (b - model.cost P ξ σ) (P ∪ model.deltaP P ξ σ) (model.nextXi P ξ σ) huv.2⟩

/-- **Theorem 2(2d) (Budget-Monotone Admissibility Left-Quotient Identity and Monotonicity)**:
In any `BudgetMonotoneModel`:
1. If `σ` is admissible at `(b, P, ξ)`, then
   `leftQuot (ℒ(b, P, ξ)) [σ] = ℒ(b - d(P, ξ, σ), P ∪ ΔP(P, ξ, σ), τ_ξ(P, ξ, σ))`;
2. If `σ` is inadmissible at `(b, P, ξ)`, then `leftQuot (ℒ(b, P, ξ)) [σ] = ∅`;
3. `b₁ ≤ b₂ → ℒ(b₁, P, ξ) ⊆ ℒ(b₂, P, ξ)`, so `≡_{ℒ(b₂, P, ξ)}` monotonically refines `≡_{ℒ(b₁, P, ξ)}`. -/
theorem thm2_2_budget_monotone_leftQuot_and_refinement {α Comp Ξ ι : Type*}
    (model : BudgetMonotoneModel α Comp Ξ ι) :
    (∀ (b : ι → ℚ) (P : Set Comp) (ξ : Ξ) (σ : α),
      model.stepAdmissible b P ξ σ →
        leftQuot (model.admissibleLang b P ξ) [σ] =
          model.admissibleLang (b - model.cost P ξ σ) (P ∪ model.deltaP P ξ σ) (model.nextXi P ξ σ)) ∧
    (∀ (b : ι → ℚ) (P : Set Comp) (ξ : Ξ) (σ : α),
      ¬ model.stepAdmissible b P ξ σ →
        leftQuot (model.admissibleLang b P ξ) [σ] = ∅) ∧
    (∀ {b₁ b₂ : ι → ℚ} (P : Set Comp) (ξ : Ξ),
      b₁ ≤ b₂ → model.admissibleLang b₁ P ξ ⊆ model.admissibleLang b₂ P ξ) ∧
    (∀ {S O : Type*} (sys : ObsSystem α S O) {b₁ b₂ : ι → ℚ} (P : Set Comp) (ξ : Ξ),
      b₁ ≤ b₂ → ∀ {s₁ s₂ : S},
        indist sys (model.admissibleLang b₂ P ξ) s₁ s₂ →
          indist sys (model.admissibleLang b₁ P ξ) s₁ s₂) := by
  have hmono : ∀ (w : List α) {b₁ b₂ : ι → ℚ} (P : Set Comp) (ξ : Ξ),
      b₁ ≤ b₂ → w ∈ model.admissibleLang b₁ P ξ → w ∈ model.admissibleLang b₂ P ξ := by
    intro w
    induction w with
    | nil => intros; trivial
    | cons σ w ih =>
        intro b₁ b₂ P ξ hb hw
        rcases hw with ⟨⟨hlab, hcost⟩, htail⟩
        have hcost₂ : model.cost P ξ σ ≤ b₂ := le_trans hcost hb
        have hb' : b₁ - model.cost P ξ σ ≤ b₂ - model.cost P ξ σ :=
          fun i ↦ sub_le_sub_right (hb i) (model.cost P ξ σ i)
        exact ⟨⟨hlab, hcost₂⟩, ih (P ∪ model.deltaP P ξ σ) (model.nextXi P ξ σ) hb' htail⟩
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro b P ξ σ hadm
    ext w
    simp [leftQuot, BudgetMonotoneModel.admissibleLang, BudgetMonotoneModel.admissibleWord, hadm]
  · intro b P ξ σ hnadm
    ext w
    simp [leftQuot, BudgetMonotoneModel.admissibleLang, BudgetMonotoneModel.admissibleWord, hnadm]
  · intro b₁ b₂ P ξ hb w hw
    exact hmono w P ξ hb hw
  · intro S O sys b₁ b₂ P ξ hb s₁ s₂ hind
    exact indist_anti (fun w hw ↦ hmono w P ξ hb hw) hind

/-- Counterexample C20 budget-dependent gated language: single zero-cost action `()` is permitted
only when remaining budget `b = 1`. -/
def c20GatedWord : ℚ → List Unit → Prop
  | _, [] => True
  | b, () :: w => b = 1 ∧ 0 ≤ b ∧ c20GatedWord (b - 0) w

/-- Admissible continuation language `c20Lang b` under budget-dependent gating `b = 1`. -/
def c20Lang (b : ℚ) : Set (List Unit) :=
  {w | c20GatedWord b w}

/-- 3-state observation system witnessing failure of equivalence refinement in Counterexample C20. -/
def c20Sys : ObsSystem Unit (Fin 3) Bool where
  step s _ := if s.val = 0 then 2 else 1
  out s := decide (s.val = 2)

/-- **Counterexample C20**: Allowing action gating to depend on remaining budget `b` breaks
both language monotonicity `ℒ(1) ⊆ ℒ(2)` and indistinguishability refinement `≡_{ℒ(2)} ⇒ ≡_{ℒ(1)}`. -/
theorem c20_budget_dependent_gating_breaks_monotonicity :
    (1 : ℚ) ≤ 2 ∧
      ¬ (c20Lang 1 ⊆ c20Lang 2) ∧
      indist c20Sys (c20Lang 2) 0 1 ∧
      ¬ indist c20Sys (c20Lang 1) 0 1 := by
  refine ⟨by norm_num, ?_, ?_, ?_⟩
  · intro hsub
    have h1 : [()] ∈ c20Lang 1 := by simp [c20Lang, c20GatedWord]
    have h2 : [()] ∈ c20Lang 2 := hsub h1
    simp [c20Lang, c20GatedWord] at h2
  · intro w hw
    cases w with
    | nil => rfl
    | cons u tl =>
        cases u
        simp [c20Lang, c20GatedWord] at hw
  · intro hind
    have h1 : [()] ∈ c20Lang 1 := by simp [c20Lang, c20GatedWord]
    have htr := hind [()] h1
    have hL : c20Sys.traceOut 0 [()] = [false, true] := rfl
    have hR : c20Sys.traceOut 1 [()] = [false, false] := rfl
    rw [hL, hR] at htr
    simp at htr

end Theorem2Part2

/-! ### Self-contained streaming minimality on the carrier reachable from one initial state -/

/-- Reachability includes every finite history from the specified initial state, across layers. -/
def StreamReach {α S O : Type*} (sys : ObsSystem α S O) (s₀ : S) :=
  {s : S // ∃ w : List α, sys.steps s₀ w = s}

instance {α S O : Type*} [Finite S] (sys : ObsSystem α S O) (s₀ : S) :
    Finite (StreamReach sys s₀) := by
  unfold StreamReach
  infer_instance

/-- The reachable carrier has no states borrowed from unreachable components of `sys`. -/
def streamReachSystem {α S O : Type*} (sys : ObsSystem α S O) (s₀ : S) :
    ObsSystem α (StreamReach sys s₀) O where
  step s σ := ⟨sys.step s.1 σ, by
    obtain ⟨w, hw⟩ := s.2
    exact ⟨w ++ [σ], by simp [steps_append, hw]⟩⟩
  out s := sys.out s.1

lemma streamReachSystem_traceOut {α S O : Type*} (sys : ObsSystem α S O) (s₀ : S)
    (s : StreamReach sys s₀) (w : List α) :
    (streamReachSystem sys s₀).traceOut s w = sys.traceOut s.1 w := by
  induction w generalizing s with
  | nil => rfl
  | cons σ w ih =>
    simp only [traceOut_cons]
    exact congrArg (List.cons (sys.out s.1)) (ih _)

/-- Full-language quotient of the reachable carrier; its clock and phase distinctions remain
inside the states whenever they affect future observations. -/
abbrev StreamReachQuot {α S O : Type*} (sys : ObsSystem α S O) (s₀ : S) :=
  Quotient (indistSetoid (streamReachSystem sys s₀) Set.univ)

lemma traceOut_drop_prefix {α S O : Type*} (sys : ObsSystem α S O)
    (s : S) (u v : List α) :
    (sys.traceOut s (u ++ v)).drop u.length = sys.traceOut (sys.steps s u) v := by
  induction u generalizing s with
  | nil => rfl
  | cons σ u ih =>
    simpa only [List.cons_append, traceOut_cons, List.length_cons,
      List.drop_succ_cons, steps_cons] using ih (sys.step s σ)

/-- Any exact deterministic streaming machine must have at least as many REACHABLE states as
the reachable future-behavior quotient. Correctness is required only from the chosen initial
states, not on arbitrary unreachable states of either machine. -/
theorem streamReachQuot_embeds_reachable_summary
    {α S O Z : Type*}
    (sys : ObsSystem α S O) (s₀ : S) (machine : ObsSystem α Z O) (z₀ : Z)
    (hcorrect : ∀ w, machine.traceOut z₀ w = sys.traceOut s₀ w) :
    Nonempty (StreamReachQuot sys s₀ ↪ StreamReach machine z₀) := by
  classical
  let chosenHistory : StreamReach sys s₀ → List α := fun s ↦ Classical.choose s.2
  have hpref (s : StreamReach sys s₀) : sys.steps s₀ (chosenHistory s) = s.1 :=
    Classical.choose_spec s.2
  let encode : StreamReach sys s₀ → StreamReach machine z₀ := fun s ↦
    ⟨machine.steps z₀ (chosenHistory s), chosenHistory s, rfl⟩
  have htrace (s : StreamReach sys s₀) (v : List α) :
      machine.traceOut (encode s).1 v = sys.traceOut s.1 v := by
    have h := congrArg (List.drop (chosenHistory s).length) (hcorrect (chosenHistory s ++ v))
    simpa only [traceOut_drop_prefix, hpref, encode] using h
  let embedding : StreamReachQuot sys s₀ → StreamReach machine z₀ :=
    fun c ↦ encode (Quotient.out c)
  have hinj : Function.Injective embedding := by
    intro a b hab
    have hind : indist (streamReachSystem sys s₀) Set.univ (Quotient.out a) (Quotient.out b) := by
      intro v _
      rw [streamReachSystem_traceOut, streamReachSystem_traceOut,
        ← htrace (Quotient.out a), ← htrace (Quotient.out b)]
      exact congrArg (fun z : StreamReach machine z₀ ↦ machine.traceOut z.1 v) hab
    rw [← Quotient.out_eq a, ← Quotient.out_eq b]
    exact Quotient.sound hind
  exact ⟨⟨embedding, hinj⟩⟩

/-- Finite-memory numerical form of the universal reachable-carrier embedding. -/
theorem streamReachQuot_card_le_reachable_summary
    {α S O Z : Type*} [Fintype S]
    (sys : ObsSystem α S O) (s₀ : S) (machine : ObsSystem α Z O) (z₀ : Z)
    [Finite (StreamReach machine z₀)]
    (hcorrect : ∀ w, machine.traceOut z₀ w = sys.traceOut s₀ w) :
    Nat.card (StreamReachQuot sys s₀) ≤ Nat.card (StreamReach machine z₀) := by
  obtain ⟨embedding⟩ := streamReachQuot_embeds_reachable_summary sys s₀ machine z₀ hcorrect
  exact Nat.card_le_card_of_injective embedding embedding.injective

/-- Quotient transitions and observations are induced by their common semantic authority. -/
def streamReachQuotSystem {α S O : Type*} (sys : ObsSystem α S O) (s₀ : S) :
    ObsSystem α (StreamReachQuot sys s₀) O where
  step c σ := Quotient.map (fun s ↦ (streamReachSystem sys s₀).step s σ) (by
    intro a b hab v _
    have h := hab (σ :: v) (Set.mem_univ _)
    exact (List.cons.inj h).2) c
  out := Quotient.lift (fun s ↦ (streamReachSystem sys s₀).out s) (by
    intro a b hab
    have h := hab [] (Set.mem_univ _)
    exact (List.cons.inj h).1)

lemma streamReachQuotSystem_traceOut {α S O : Type*} (sys : ObsSystem α S O) (s₀ : S)
    (s : StreamReach sys s₀) (w : List α) :
    (streamReachQuotSystem sys s₀).traceOut (Quotient.mk _ s) w = sys.traceOut s.1 w := by
  induction w generalizing s with
  | nil => rfl
  | cons σ w ih =>
    change sys.out s.1 ::
      (streamReachQuotSystem sys s₀).traceOut
        (Quotient.mk _ ((streamReachSystem sys s₀).step s σ)) w = _
    rw [ih]
    rfl

/-- Every quotient class is realized by an actual stream from `s₀`; the canonical machine
therefore attains exactly the lower bound on reachable state cardinality. -/
theorem streamReachQuot_minimum_achieved {α S O : Type*} [Fintype S]
    (sys : ObsSystem α S O) (s₀ : S) :
    let machine := streamReachQuotSystem sys s₀
    let init : StreamReachQuot sys s₀ := Quotient.mk _ ⟨s₀, [], rfl⟩
    (∀ w, machine.traceOut init w = sys.traceOut s₀ w) ∧
      Nat.card (StreamReach machine init) = Nat.card (StreamReachQuot sys s₀) := by
  classical
  intro machine init
  have hsteps (s : StreamReach sys s₀) (w : List α) :
      machine.steps (Quotient.mk _ s) w =
        Quotient.mk _ ⟨sys.steps s.1 w, by
          obtain ⟨u, hu⟩ := s.2
          exact ⟨u ++ w, by rw [steps_append, hu]⟩⟩ := by
    induction w generalizing s with
    | nil => rfl
    | cons σ w ih => exact ih ((streamReachSystem sys s₀).step s σ)
  have hreach : ∀ c : StreamReachQuot sys s₀, ∃ w, machine.steps init w = c := by
    intro c
    obtain ⟨s, rfl⟩ := Quotient.exists_rep c
    obtain ⟨w, hw⟩ := s.2
    refine ⟨w, ?_⟩
    exact (hsteps ⟨s₀, [], steps_nil sys s₀⟩ w).trans
      (congrArg (Quotient.mk _) (Subtype.ext hw))
  refine ⟨fun w ↦ streamReachQuotSystem_traceOut sys s₀ ⟨s₀, [], rfl⟩ w, ?_⟩
  let equiv : StreamReach machine init ≃ StreamReachQuot sys s₀ :=
    { toFun := Subtype.val
      invFun := fun c ↦ ⟨c, hreach c⟩
      left_inv := fun _ ↦ rfl
      right_inv := fun _ ↦ rfl }
  exact Nat.card_congr equiv

/-! ## Part 4: Theorem 2(3) — Exact Bounded-Horizon and Insert-Delete State Counts (Eq. 4.1) -/

section Theorem2Part3

/-- Idempotent single-element union threshold system on `Finset (Fin n)`:
`step X u = insert u X`, `out X = decide (k ≤ X.card)`. -/
def unionThreshSys (n k : ℕ) : ObsSystem (Fin n) (Finset (Fin n)) Bool where
  step X u := insert u X
  out X := decide (k ≤ X.card)

@[simp]
private lemma unionThreshSys_step (n k : ℕ) (X : Finset (Fin n)) (u : Fin n) :
    (unionThreshSys n k).step X u = insert u X := rfl

@[simp]
private lemma unionThreshSys_out (n k : ℕ) (X : Finset (Fin n)) :
    (unionThreshSys n k).out X = decide (k ≤ X.card) := rfl

/-- Bounded-horizon continuation language `ℒ_{≤ h} = {w : List (Fin n) | w.length ≤ h}`. -/
def boundedHorizonLang (n h : ℕ) : Set (List (Fin n)) :=
  {w | w.length ≤ h}

private lemma unionThreshSys_steps (n k : ℕ) (X : Finset (Fin n)) (w : List (Fin n)) :
    (unionThreshSys n k).steps X w = X ∪ w.toFinset := by
  induction w generalizing X with
  | nil => simp
  | cons u w ih =>
      rw [steps_cons, unionThreshSys_step, ih]
      ext x
      simp

private lemma unionThreshSys_traceOut_true_of_le {n k : ℕ} :
    ∀ (X : Finset (Fin n)) (w : List (Fin n)),
      k ≤ X.card → (unionThreshSys n k).traceOut X w = List.replicate (w.length + 1) true
  | X, [], hX => by
      simp [hX]
  | X, u :: w, hX => by
      have hX' : k ≤ (insert u X).card :=
        le_trans hX (Finset.card_le_card (Finset.subset_insert u X))
      rw [traceOut_cons, unionThreshSys_out, unionThreshSys_step,
        unionThreshSys_traceOut_true_of_le (insert u X) w hX']
      simp [hX, List.replicate_succ]

private lemma unionThreshSys_traceOut_false_of_add_lt {n k : ℕ} :
    ∀ (X : Finset (Fin n)) (w : List (Fin n)),
      X.card + w.length < k →
        (unionThreshSys n k).traceOut X w = List.replicate (w.length + 1) false
  | X, [], hlt => by
      have hnot : ¬ (k ≤ X.card) := by omega
      simp [hnot]
  | X, u :: w, hlt => by
      have hnot : ¬ (k ≤ X.card) := by
        simp only [List.length_cons] at hlt
        omega
      have hins : (insert u X).card ≤ X.card + 1 := Finset.card_insert_le u X
      have hlt' : (insert u X).card + w.length < k := by
        simp only [List.length_cons] at hlt
        omega
      rw [traceOut_cons, unionThreshSys_out, unionThreshSys_step,
        unionThreshSys_traceOut_false_of_add_lt (insert u X) w hlt']
      simp [hnot, List.replicate_succ]

private lemma unionThreshSys_sep_of_card_lt {n k h : ℕ} (hk_le : k ≤ n)
    {A B : Finset (Fin n)} (hA_lo : k - h ≤ A.card) (hA_hi : A.card < k)
    (hB_lt : B.card < A.card) :
    ¬ indist (unionThreshSys n k) (boundedHorizonLang n h) A B := by
  intro hind
  let r := k - A.card
  have hr_le_h : r ≤ h := by omega
  have hcomp_card : r ≤ (Finset.univ \ A).card := by
    rw [Finset.card_sdiff_of_subset (Finset.subset_univ A), Finset.card_univ, Fintype.card_fin]
    omega
  rcases Finset.exists_subset_card_eq hcomp_card with ⟨T, hT_sub, hT_card⟩
  let w := T.toList
  have hw_len : w.length ≤ h := by
    rw [Finset.length_toList, hT_card]
    exact hr_le_h
  have hw_set : w.toFinset = T := Finset.toList_toFinset T
  have hdisj : Disjoint A T := by
    rw [Finset.disjoint_left]
    intro x hxA hxT
    exact (Finset.mem_sdiff.mp (hT_sub hxT)).2 hxA
  have hA_end : ((unionThreshSys n k).steps A w).card = k := by
    rw [unionThreshSys_steps, hw_set, Finset.card_union_of_disjoint hdisj, hT_card]
    omega
  have hB_end : ((unionThreshSys n k).steps B w).card < k := by
    rw [unionThreshSys_steps, hw_set]
    have hle := Finset.card_union_le B T
    omega
  have hout := out_steps_eq_of_traceOut_eq (unionThreshSys n k) (hind w hw_len)
  rw [unionThreshSys_out, unionThreshSys_out, hA_end] at hout
  have hnot : ¬ (k ≤ ((unionThreshSys n k).steps B w).card) := not_le.mpr hB_end
  simp [hnot] at hout

/-- **Theorem 2(3a) (Complete 3-Band Characterization of Bounded-Horizon Union Indistinguishability)**:
For `k ≤ n`, `X` and `Y` are indistinguishable over `boundedHorizonLang n h` on `unionThreshSys n k`
if and only if:
1. Both lie in the saturated band (`k ≤ X.card ∧ k ≤ Y.card`), or
2. Both lie in the unreachable dead band (`X.card < k - h ∧ Y.card < k - h`), or
3. They are equal inside the active critical band (`k - h ≤ X.card ∧ X.card < k ∧ X = Y`). -/
theorem thm2_3_unionThresh_indist_iff {n k h : ℕ} (hk_le : k ≤ n) (X Y : Finset (Fin n)) :
    indist (unionThreshSys n k) (boundedHorizonLang n h) X Y ↔
      (k ≤ X.card ∧ k ≤ Y.card) ∨
      (X.card < k - h ∧ Y.card < k - h) ∨
      (k - h ≤ X.card ∧ X.card < k ∧ X = Y) := by
  constructor
  · intro hind
    have h0 := hind [] (by simp [boundedHorizonLang])
    simp only [traceOut_nil, unionThreshSys, List.cons.injEq, and_true,
      decide_eq_decide] at h0
    by_cases hX_sat : k ≤ X.card
    · exact Or.inl ⟨hX_sat, h0.mp hX_sat⟩
    · have hX_lt : X.card < k := not_le.mp hX_sat
      have hY_lt : Y.card < k := not_le.mp (fun hY ↦ hX_sat (h0.mpr hY))
      by_cases hdead : X.card < k - h ∧ Y.card < k - h
      · exact Or.inr (Or.inl hdead)
      · have hcard_eq : X.card = Y.card := by
          rcases lt_trichotomy X.card Y.card with hlt | heq | hgt
          · have hY_lo : k - h ≤ Y.card := by omega
            exact False.elim
              (unionThreshSys_sep_of_card_lt hk_le hY_lo hY_lt hlt (indist_symm hind))
          · exact heq
          · have hX_lo : k - h ≤ X.card := by omega
            exact False.elim (unionThreshSys_sep_of_card_lt hk_le hX_lo hX_lt hgt hind)
        have hX_lo : k - h ≤ X.card := by omega
        refine Or.inr (Or.inr ⟨hX_lo, hX_lt, ?_⟩)
        by_contra hne
        have hnot_sub : ¬ (Y ⊆ X) := fun hsub ↦
          hne (Finset.eq_of_subset_of_card_le hsub (le_of_eq hcard_eq)).symm
        rcases Finset.not_subset.mp hnot_sub with ⟨yStar, hyY, hyX⟩
        let r := k - X.card
        have hr_pos : 1 ≤ r := by omega
        have hr_le_h : r ≤ h := by omega
        let R := (Finset.univ : Finset (Fin n)) \ insert yStar X
        have hR_card : r - 1 ≤ R.card := by
          rw [Finset.card_sdiff_of_subset (Finset.subset_univ _), Finset.card_univ,
            Fintype.card_fin, Finset.card_insert_of_notMem hyX]
          omega
        rcases Finset.exists_subset_card_eq hR_card with ⟨T, hT_sub, hT_card⟩
        have hy_not_T : yStar ∉ T := fun hyT ↦
          (Finset.mem_sdiff.mp (hT_sub hyT)).2 (Finset.mem_insert_self yStar X)
        let T' := insert yStar T
        have hT'_card : T'.card = r := by
          rw [Finset.card_insert_of_notMem hy_not_T, hT_card]
          omega
        let w := T'.toList
        have hw_len : w.length ≤ h := by
          rw [Finset.length_toList, hT'_card]
          exact hr_le_h
        have hw_set : w.toFinset = T' := Finset.toList_toFinset T'
        have hdisj_XT' : Disjoint X T' := by
          rw [Finset.disjoint_left]
          intro z hzX hzT'
          rcases Finset.mem_insert.mp hzT' with rfl | hzT
          · exact hyX hzX
          · exact (Finset.mem_sdiff.mp (hT_sub hzT)).2 (Finset.mem_insert_of_mem hzX)
        have hX_end : ((unionThreshSys n k).steps X w).card = k := by
          rw [unionThreshSys_steps, hw_set, Finset.card_union_of_disjoint hdisj_XT', hT'_card]
          omega
        have hYT'_eq : Y ∪ T' = Y ∪ T := by
          ext z
          simp only [T', Finset.mem_union, Finset.mem_insert]
          constructor
          · rintro (hzY | rfl | hzT)
            · exact Or.inl hzY
            · exact Or.inl hyY
            · exact Or.inr hzT
          · rintro (hzY | hzT)
            · exact Or.inl hzY
            · exact Or.inr (Or.inr hzT)
        have hY_end : ((unionThreshSys n k).steps Y w).card < k := by
          rw [unionThreshSys_steps, hw_set, hYT'_eq]
          have hle := Finset.card_union_le Y T
          omega
        have hout := out_steps_eq_of_traceOut_eq (unionThreshSys n k) (hind w hw_len)
        rw [unionThreshSys_out, unionThreshSys_out, hX_end] at hout
        have hnot : ¬ (k ≤ ((unionThreshSys n k).steps Y w).card) := not_le.mpr hY_end
        simp [hnot] at hout
  · rintro (⟨hX, hY⟩ | ⟨hX, hY⟩ | ⟨_, _, rfl⟩)
    · intro w _
      rw [unionThreshSys_traceOut_true_of_le X w hX, unionThreshSys_traceOut_true_of_le Y w hY]
    · intro w hw
      change w.length ≤ h at hw
      rw [unionThreshSys_traceOut_false_of_add_lt X w (by omega),
          unionThreshSys_traceOut_false_of_add_lt Y w (by omega)]
    · exact indist_refl _ _ X

/-- Active critical band `{X ⊆ Fin n | k - h ≤ |X| < k}` of distinct singleton classes. -/
def unionThreshActiveBand (n k h : ℕ) : Finset (Finset (Fin n)) :=
  Finset.univ.filter fun X : Finset (Fin n) ↦ k - h ≤ X.card ∧ X.card < k

/-- Canonical dead-band representative `{∅}` when `h < k`, and `∅` otherwise. -/
def unionThreshDeadRep (n k h : ℕ) : Finset (Finset (Fin n)) :=
  if h < k then {∅} else ∅

/-- Explicit `Finset` of canonical representatives for all equivalence classes of
`indist (unionThreshSys n k) (boundedHorizonLang n h)` on `Finset (Fin n)`. -/
def unionThreshCanonReps (n k h : ℕ) : Finset (Finset (Fin n)) :=
  ({Finset.univ} ∪ unionThreshDeadRep n k h) ∪ unionThreshActiveBand n k h

/-- Exact cardinality of `unionThreshCanonReps n k h` (`1 ≤ k ≤ n`), matching Eq. (4.1). -/
theorem unionThreshCanonReps_card {n k h : ℕ} (hk_pos : 1 ≤ k) (hk_le : k ≤ n) :
    (unionThreshCanonReps n k h).card =
      1 + (if h < k then 1 else 0) + ∑ j ∈ Finset.Ico (k - h) k, n.choose j := by
  have huniv_card : (Finset.univ : Finset (Fin n)).card = n := by simp
  have hdisj₁ : Disjoint ({Finset.univ} : Finset (Finset (Fin n))) (unionThreshDeadRep n k h) := by
    rw [Finset.disjoint_left]
    intro X h₁ h₂
    rw [Finset.mem_singleton] at h₁
    subst h₁
    unfold unionThreshDeadRep at h₂
    split_ifs at h₂ with hlt
    · rw [Finset.mem_singleton] at h₂
      have hcard := congrArg Finset.card h₂
      simp only [huniv_card, Finset.card_empty] at hcard
      omega
    · exact Finset.notMem_empty _ h₂
  have hdisj₂ :
      Disjoint (({Finset.univ} : Finset (Finset (Fin n))) ∪ unionThreshDeadRep n k h)
        (unionThreshActiveBand n k h) := by
    rw [Finset.disjoint_left]
    intro X h₁₂ hact
    simp only [unionThreshActiveBand, Finset.mem_filter, Finset.mem_univ, true_and] at hact
    rcases Finset.mem_union.mp h₁₂ with h₁ | h₂
    · rw [Finset.mem_singleton] at h₁
      subst h₁
      rw [huniv_card] at hact
      omega
    · unfold unionThreshDeadRep at h₂
      split_ifs at h₂ with hlt
      · rw [Finset.mem_singleton] at h₂
        subst h₂
        simp only [Finset.card_empty] at hact
        omega
      · exact Finset.notMem_empty _ h₂
  have hdead_card : (unionThreshDeadRep n k h).card = if h < k then 1 else 0 := by
    unfold unionThreshDeadRep
    split_ifs <;> simp
  have hact_eq :
      unionThreshActiveBand n k h =
        (Finset.Ico (k - h) k).biUnion
          (fun j ↦ Finset.powersetCard j (Finset.univ : Finset (Fin n))) := by
    ext X
    simp only [unionThreshActiveBand, Finset.mem_filter, Finset.mem_univ, true_and,
      Finset.mem_biUnion, Finset.mem_Ico, Finset.mem_powersetCard, Finset.subset_univ]
    constructor
    · intro hX
      exact ⟨X.card, hX, rfl⟩
    · rintro ⟨j, hj, rfl⟩
      exact hj
  have hact_card : (unionThreshActiveBand n k h).card = ∑ j ∈ Finset.Ico (k - h) k, n.choose j := by
    rw [hact_eq, Finset.card_biUnion]
    · apply Finset.sum_congr rfl
      intro j _
      rw [Finset.card_powersetCard, huniv_card]
    · intro j₁ _ j₂ _ hne
      change Disjoint _ _
      rw [Finset.disjoint_left]
      intro X h₁ h₂
      have hc₁ : X.card = j₁ := (Finset.mem_powersetCard.mp h₁).2
      have hc₂ : X.card = j₂ := (Finset.mem_powersetCard.mp h₂).2
      exact hne (hc₁.symm.trans hc₂)
  unfold unionThreshCanonReps
  rw [Finset.card_union_of_disjoint hdisj₂, Finset.card_union_of_disjoint hdisj₁,
      Finset.card_singleton, hdead_card, hact_card]

/-- Explicit bijection between canonical representatives `{X // X ∈ unionThreshCanonReps n k h}`
and the bounded-horizon indistinguishability quotient space (`1 ≤ k ≤ n`). -/
noncomputable def unionThreshQuotEquiv {n k h : ℕ} (hk_pos : 1 ≤ k) (hk_le : k ≤ n) :
    {X // X ∈ unionThreshCanonReps n k h} ≃
      Quotient (indistSetoid (unionThreshSys n k) (boundedHorizonLang n h)) := by
  have huniv_card : (Finset.univ : Finset (Fin n)).card = n := by simp
  have hmem_iff : ∀ X : Finset (Fin n),
      X ∈ unionThreshCanonReps n k h ↔
        X = Finset.univ ∨ (h < k ∧ X = ∅) ∨ (k - h ≤ X.card ∧ X.card < k) := by
    intro X
    simp only [unionThreshCanonReps, unionThreshDeadRep, unionThreshActiveBand,
      Finset.mem_union, Finset.mem_singleton, Finset.mem_filter, Finset.mem_univ, true_and]
    constructor
    · rintro ((rfl | hdead) | hact)
      · exact Or.inl rfl
      · split_ifs at hdead with hlt
        · rw [Finset.mem_singleton] at hdead
          exact Or.inr (Or.inl ⟨hlt, hdead⟩)
        · exact False.elim (Finset.notMem_empty _ hdead)
      · exact Or.inr (Or.inr hact)
    · rintro (rfl | ⟨hlt, rfl⟩ | hact)
      · exact Or.inl (Or.inl rfl)
      · left; right; simp [hlt]
      · exact Or.inr hact
  refine Equiv.ofBijective
    (fun X ↦ Quotient.mk (indistSetoid (unionThreshSys n k) (boundedHorizonLang n h)) X.1) ⟨?_, ?_⟩
  · rintro ⟨X, hX⟩ ⟨Y, hY⟩ hEq
    ext1
    have hind : indist (unionThreshSys n k) (boundedHorizonLang n h) X Y := Quotient.exact hEq
    rcases (thm2_3_unionThresh_indist_iff hk_le X Y).mp hind with
      ⟨hX_sat, hY_sat⟩ | ⟨hX_dead, hY_dead⟩ | ⟨_, _, hXY⟩
    · have hX_eq : X = Finset.univ := by
        rcases (hmem_iff X).mp hX with rfl | ⟨_, rfl⟩ | ⟨_, hlt⟩
        · rfl
        · simp at hX_sat; omega
        · omega
      have hY_eq : Y = Finset.univ := by
        rcases (hmem_iff Y).mp hY with rfl | ⟨_, rfl⟩ | ⟨_, hlt⟩
        · rfl
        · simp at hY_sat; omega
        · omega
      exact hX_eq.trans hY_eq.symm
    · have hX_eq : X = ∅ := by
        rcases (hmem_iff X).mp hX with rfl | ⟨_, rfl⟩ | ⟨hlo, _⟩
        · rw [huniv_card] at hX_dead; omega
        · rfl
        · omega
      have hY_eq : Y = ∅ := by
        rcases (hmem_iff Y).mp hY with rfl | ⟨_, rfl⟩ | ⟨hlo, _⟩
        · rw [huniv_card] at hY_dead; omega
        · rfl
        · omega
      exact hX_eq.trans hY_eq.symm
    · exact hXY
  · intro q
    refine Quotient.inductionOn q fun X ↦ ?_
    by_cases hsat : k ≤ X.card
    · refine ⟨⟨Finset.univ, (hmem_iff _).mpr (Or.inl rfl)⟩, Quotient.sound ?_⟩
      exact (thm2_3_unionThresh_indist_iff hk_le Finset.univ X).mpr
        (Or.inl ⟨by rw [huniv_card]; exact hk_le, hsat⟩)
    · by_cases hdead : X.card < k - h
      · have hlt : h < k := by omega
        refine ⟨⟨∅, (hmem_iff _).mpr (Or.inr (Or.inl ⟨hlt, rfl⟩))⟩, Quotient.sound ?_⟩
        exact (thm2_3_unionThresh_indist_iff hk_le ∅ X).mpr
          (Or.inr (Or.inl ⟨by simp; omega, hdead⟩))
      · have hact : k - h ≤ X.card ∧ X.card < k := by omega
        exact ⟨⟨X, (hmem_iff _).mpr (Or.inr (Or.inr hact))⟩, rfl⟩

open Classical in
/-- **Theorem 2(3b) (Exact Bounded-Horizon State Count Formula, Eq. 4.1)**:
For `1 ≤ k ≤ n` and any horizon `h : ℕ`, the exact number of indistinguishability equivalence
classes of `Finset (Fin n)` under `boundedHorizonLang n h` on `unionThreshSys n k` equals
`1 + (if h < k then 1 else 0) + ∑ j ∈ Finset.Ico (k - h) k, n.choose j`. -/
theorem thm2_3_bounded_horizon_card {n k h : ℕ} (hk_pos : 1 ≤ k) (hk_le : k ≤ n) :
    Fintype.card (Quotient (indistSetoid (unionThreshSys n k) (boundedHorizonLang n h))) =
      1 + (if h < k then 1 else 0) + ∑ j ∈ Finset.Ico (k - h) k, n.choose j := by
  rw [← Fintype.card_congr (unionThreshQuotEquiv hk_pos hk_le), Fintype.card_coe]
  exact unionThreshCanonReps_card hk_pos hk_le

open Classical in
/-- Special cases of Eq. (4.1): at `h = 0` there are `2` classes, and for `k ≤ h` there are
`1 + ∑ j ∈ Finset.range k, n.choose j` classes. -/
theorem thm2_3_bounded_horizon_special_cases {n k : ℕ} (hk_pos : 1 ≤ k) (hk_le : k ≤ n) :
    Fintype.card (Quotient (indistSetoid (unionThreshSys n k) (boundedHorizonLang n 0))) = 2 ∧
      ∀ {h : ℕ}, k ≤ h →
        Fintype.card (Quotient (indistSetoid (unionThreshSys n k) (boundedHorizonLang n h))) =
          1 + ∑ j ∈ Finset.range k, n.choose j := by
  refine ⟨?_, ?_⟩
  · rw [thm2_3_bounded_horizon_card hk_pos hk_le]
    have hlt : 0 < k := by omega
    simp [hlt]
  · intro h hkh
    rw [thm2_3_bounded_horizon_card hk_pos hk_le]
    have hnot : ¬ (h < k) := not_lt.mpr hkh
    have hsub : k - h = 0 := Nat.sub_eq_zero_of_le hkh
    have hIco : Finset.Ico 0 k = Finset.range k := by
      ext j; simp
    simp [hnot, hsub, hIco]

/-- Insert-and-delete threshold observation system on `Finset (Fin n)` over `Bool × Fin n`:
`(true, u)` inserts `u`, `(false, u)` deletes `u`, and `out X = decide (k ≤ X.card)`. -/
def insDelThreshSys (n k : ℕ) : ObsSystem (Bool × Fin n) (Finset (Fin n)) Bool where
  step X act := if act.1 then insert act.2 X else X.erase act.2
  out X := decide (k ≤ X.card)

@[simp]
private lemma insDelThreshSys_step (n k : ℕ) (X : Finset (Fin n)) (act : Bool × Fin n) :
    (insDelThreshSys n k).step X act = if act.1 then insert act.2 X else X.erase act.2 := rfl

@[simp]
private lemma insDelThreshSys_out (n k : ℕ) (X : Finset (Fin n)) :
    (insDelThreshSys n k).out X = decide (k ≤ X.card) := rfl

private lemma insDelThreshSys_steps_del (n k : ℕ) (X : Finset (Fin n)) (L : List (Fin n)) :
    (insDelThreshSys n k).steps X (L.map fun u ↦ (false, u)) = X \ L.toFinset := by
  induction L generalizing X with
  | nil => simp
  | cons u L ih =>
      rw [List.map_cons, steps_cons, insDelThreshSys_step]
      simp only [Bool.false_eq_true, ↓reduceIte]
      rw [ih]
      ext x
      simp [and_left_comm, and_assoc]

private lemma insDelThreshSys_steps_ins (n k : ℕ) (X : Finset (Fin n)) (L : List (Fin n)) :
    (insDelThreshSys n k).steps X (L.map fun u ↦ (true, u)) = X ∪ L.toFinset := by
  induction L generalizing X with
  | nil => simp
  | cons u L ih =>
      rw [List.map_cons, steps_cons, insDelThreshSys_step]
      simp only [↓reduceIte]
      rw [ih]
      ext x
      simp

private lemma insDelThreshSys_sep_of_mem_sdiff {n k : ℕ} (hk_pos : 1 ≤ k) (hk_le : k ≤ n)
    {A B : Finset (Fin n)} {xStar : Fin n} (hxA : xStar ∈ A) (hxB : xStar ∉ B) :
    ¬ indist (insDelThreshSys n k) Set.univ A B := by
  intro hind
  let others : Finset (Fin n) := (Finset.univ : Finset (Fin n)).erase xStar
  have hothers_card : k - 1 ≤ others.card := by
    rw [Finset.card_erase_of_mem (Finset.mem_univ xStar), Finset.card_univ, Fintype.card_fin]
    omega
  rcases Finset.exists_subset_card_eq hothers_card with ⟨K₀, hK₀_sub, hK₀_card⟩
  have hx_not_K₀ : xStar ∉ K₀ := fun hxK ↦
    Finset.notMem_erase xStar Finset.univ (hK₀_sub hxK)
  let w : List (Bool × Fin n) :=
    (others.toList.map fun u ↦ (false, u)) ++ (K₀.toList.map fun u ↦ (true, u))
  have hA_del : A \ others = {xStar} := by
    ext x
    simp only [others, Finset.mem_sdiff, Finset.mem_erase, Finset.mem_univ, and_true,
      Finset.mem_singleton]
    constructor
    · intro h
      by_contra hne
      exact h.2 hne
    · rintro rfl
      exact ⟨hxA, fun hne ↦ hne rfl⟩
  have hB_del : B \ others = ∅ := by
    ext x
    simp only [others, Finset.mem_sdiff, Finset.mem_erase, Finset.mem_univ, and_true,
      Finset.notMem_empty, iff_false]
    rintro ⟨hx_in_B, hnot_ne⟩
    have hEq : x = xStar := Classical.byContradiction hnot_ne
    exact hxB (hEq ▸ hx_in_B)
  have hA_end : ((insDelThreshSys n k).steps A w).card = k := by
    simp only [w, steps_append, insDelThreshSys_steps_del, insDelThreshSys_steps_ins,
      Finset.toList_toFinset, hA_del]
    have hins : ({xStar} : Finset (Fin n)) ∪ K₀ = insert xStar K₀ := by
      ext x; simp
    rw [hins, Finset.card_insert_of_notMem hx_not_K₀, hK₀_card]
    omega
  have hB_end : ((insDelThreshSys n k).steps B w).card = k - 1 := by
    simp only [w, steps_append, insDelThreshSys_steps_del, insDelThreshSys_steps_ins,
      Finset.toList_toFinset, hB_del, Finset.empty_union, hK₀_card]
  have hout := out_steps_eq_of_traceOut_eq (insDelThreshSys n k) (hind w trivial)
  rw [insDelThreshSys_out, insDelThreshSys_out, hA_end, hB_end] at hout
  have hnot : ¬ (k ≤ k - 1) := by omega
  simp [hnot] at hout

/-- **Theorem 2(3c) (Insert + Delete Full-Language Indistinguishability Is Exact Equality)**:
For `1 ≤ k ≤ n`, two subsets `X, Y : Finset (Fin n)` are indistinguishable on `insDelThreshSys n k`
over `Set.univ` if and only if `X = Y`. -/
theorem thm2_3_insDel_indist_iff {n k : ℕ} (hk_pos : 1 ≤ k) (hk_le : k ≤ n)
    (X Y : Finset (Fin n)) :
    indist (insDelThreshSys n k) Set.univ X Y ↔ X = Y := by
  constructor
  · intro hind
    by_contra hne
    by_cases hsub : X ⊆ Y
    · have hnot_sub : ¬ (Y ⊆ X) := fun hYX ↦ hne (Finset.Subset.antisymm hsub hYX)
      rcases Finset.not_subset.mp hnot_sub with ⟨yStar, hyY, hyX⟩
      exact insDelThreshSys_sep_of_mem_sdiff hk_pos hk_le hyY hyX (indist_symm hind)
    · rcases Finset.not_subset.mp hsub with ⟨xStar, hxX, hxY⟩
      exact insDelThreshSys_sep_of_mem_sdiff hk_pos hk_le hxX hxY hind
  · rintro rfl
    exact indist_refl _ _ X

open Classical in
/-- **Theorem 2(3d) (Exact `2^n` Coarsest State Count Under Insert + Delete)**:
For `1 ≤ k ≤ n`, the exact number of indistinguishability equivalence classes on `Finset (Fin n)`
under `insDelThreshSys n k` over `Set.univ` is `2 ^ n`. -/
theorem thm2_3_insDel_card {n k : ℕ} (hk_pos : 1 ≤ k) (hk_le : k ≤ n) :
    Fintype.card (Quotient (indistSetoid (insDelThreshSys n k) Set.univ)) = 2 ^ n := by
  have hbij : Function.Bijective
      (fun X : Finset (Fin n) ↦ Quotient.mk (indistSetoid (insDelThreshSys n k) Set.univ) X) := by
    refine ⟨fun X Y hEq ↦ ?_, fun q ↦ Quotient.inductionOn q fun X ↦ ⟨X, rfl⟩⟩
    exact (thm2_3_insDel_indist_iff hk_pos hk_le X Y).mp (Quotient.exact hEq)
  rw [← Fintype.card_congr (Equiv.ofBijective _ hbij)]
  simp

/-- Every subset is reached from the single empty initial state by an explicit insertion word. -/
theorem insDelThreshSys_reachable_from_empty (n k : ℕ) (X : Finset (Fin n)) :
    ∃ w, (insDelThreshSys n k).steps ∅ w = X := by
  refine ⟨X.toList.map (fun u ↦ (true, u)), ?_⟩
  rw [insDelThreshSys_steps_ins]
  simp

/-- The `2^n` resurgence is a lower bound on reachable streaming memory even from ONE initial
state, rather than a count inflated by arbitrary unreachable initial configurations. -/
theorem thm2_3_insDel_single_initial_streaming_lower_bound
    {n k : ℕ} (hk_pos : 1 ≤ k) (hk_le : k ≤ n) {Z : Type*}
    (machine : ObsSystem (Bool × Fin n) Z Bool) (z₀ : Z)
    [Finite (StreamReach machine z₀)]
    (hcorrect : ∀ w, machine.traceOut z₀ w = (insDelThreshSys n k).traceOut ∅ w) :
    2 ^ n ≤ Nat.card (StreamReach machine z₀) := by
  classical
  let embed : Finset (Fin n) → StreamReachQuot (insDelThreshSys n k) ∅ := fun X ↦
    Quotient.mk _ ⟨X, insDelThreshSys_reachable_from_empty n k X⟩
  have hinj : Function.Injective embed := by
    intro X Y hXY
    have h := Quotient.exact hXY
    apply (thm2_3_insDel_indist_iff hk_pos hk_le X Y).mp
    intro w hw
    have ht := h w hw
    exact (streamReachSystem_traceOut (insDelThreshSys n k) ∅ _ w).symm.trans
      (ht.trans (streamReachSystem_traceOut (insDelThreshSys n k) ∅ _ w))
  have hcard : 2 ^ n ≤ Nat.card (StreamReachQuot (insDelThreshSys n k) ∅) := by
    have h := Nat.card_le_card_of_injective embed hinj
    simpa using h
  exact hcard.trans
    (streamReachQuot_card_le_reachable_summary (insDelThreshSys n k) ∅ machine z₀ hcorrect)

end Theorem2Part3

/-! ## Part 5: Corollary 2a — Finite-Horizon Stochastic Continuation Sufficiency with Controller Memory -/

section Corollary2a

universe u

/-- Finite-support discrete probability mass function over a finite type `α`. -/
structure FinPMF (α : Type*) [Fintype α] where
  prob       : α → ℝ
  nonneg     : ∀ x, 0 ≤ prob x
  sum_eq_one : ∑ x : α, prob x = 1

@[ext]
lemma FinPMF.ext {α : Type*} [Fintype α] {p q : FinPMF α} (h : ∀ x, p.prob x = q.prob x) :
    p = q := by
  cases p
  cases q
  simp only [mk.injEq]
  funext x
  exact h x

/-- Point-mass (Dirac) PMF concentrated on `a : α`. -/
noncomputable def FinPMF.pure {α : Type*} [Fintype α] (a : α) : FinPMF α where
  prob x := @ite ℝ (x = a) (Classical.propDecidable (x = a)) 1 0
  nonneg x := by
    classical
    split_ifs <;> norm_num
  sum_eq_one := by
    classical
    simp

lemma FinPMF.pure_prob {α : Type*} [Fintype α] [DecidableEq α] (a x : α) :
    (FinPMF.pure a).prob x = if x = a then 1 else 0 := by
  dsimp [FinPMF.pure]
  congr

/-- Monadic bind (Fubini / discrete Markov kernel composition) for finite PMFs. -/
def FinPMF.bind {α β : Type*} [Fintype α] [Fintype β]
    (p : FinPMF α) (k : α → FinPMF β) : FinPMF β where
  prob b := ∑ a : α, p.prob a * (k a).prob b
  nonneg b := Finset.sum_nonneg fun a _ ↦ mul_nonneg (p.nonneg a) ((k a).nonneg b)
  sum_eq_one := by
    calc
      ∑ b : β, ∑ a : α, p.prob a * (k a).prob b
          = ∑ a : α, ∑ b : β, p.prob a * (k a).prob b := Finset.sum_comm
      _ = ∑ a : α, p.prob a * (∑ b : β, (k a).prob b) := by
          apply Finset.sum_congr rfl
          intro a _
          rw [← Finset.mul_sum]
      _ = ∑ a : α, p.prob a := by
          apply Finset.sum_congr rfl
          intro a _
          rw [(k a).sum_eq_one, mul_one]
      _ = 1 := p.sum_eq_one

/-- Pushforward of a finite PMF `p` along `f : α → β`. -/
noncomputable def FinPMF.map {α β : Type*} [Fintype α] [Fintype β]
    (p : FinPMF α) (f : α → β) : FinPMF β :=
  p.bind fun a ↦ FinPMF.pure (f a)

lemma FinPMF.pure_bind {α β : Type*} [Fintype α] [Fintype β] (a : α) (k : α → FinPMF β) :
    (FinPMF.pure a).bind k = k a := by
  classical
  ext b
  simp [FinPMF.bind, FinPMF.pure_prob]

/-- Fubini pushforward-composition law `(p.map f).bind k = p.bind (k ∘ f)`. -/
lemma FinPMF.bind_map {α β γ : Type*} [Fintype α] [Fintype β] [Fintype γ]
    (p : FinPMF α) (f : α → β) (k : β → FinPMF γ) :
    (p.map f).bind k = p.bind (fun a ↦ k (f a)) := by
  classical
  ext z
  simp only [FinPMF.map, FinPMF.bind, FinPMF.pure_prob]
  calc
    ∑ b : β, (∑ a : α, p.prob a * (if b = f a then (1 : ℝ) else 0)) * (k b).prob z
        = ∑ b : β, ∑ a : α, (p.prob a * (if b = f a then (1 : ℝ) else 0)) * (k b).prob z := by
            apply Finset.sum_congr rfl
            intro b _
            rw [Finset.sum_mul]
    _ = ∑ a : α, ∑ b : β, (p.prob a * (if b = f a then (1 : ℝ) else 0)) * (k b).prob z :=
          Finset.sum_comm
    _ = ∑ a : α, ∑ b : β, (if b = f a then p.prob a * (k b).prob z else 0) := by
          apply Finset.sum_congr rfl
          intro a _
          apply Finset.sum_congr rfl
          intro b _
          split_ifs <;> ring
    _ = ∑ a : α, p.prob a * (k (f a)).prob z := by
          apply Finset.sum_congr rfl
          intro a _
          simp

/-- Extended controller-system state `s̃ = (s, m)` pairing underlying state `s` with controller
memory `m`. -/
abbrev ExtState (S M : Type u) : Type u := S × M

/-- First-step controller decision: either terminate via `τ : A_term` or continue via `a : A_cont`. -/
inductive StepDecision (A_term A_cont : Type u) : Type u
  | stop : A_term → StepDecision A_term A_cont
  | cont : A_cont → StepDecision A_term A_cont
  deriving DecidableEq

/-- Canonical bijection between `StepDecision A_term A_cont` and `A_term ⊕ A_cont`. -/
def stepDecisionEquivSum (A_term A_cont : Type u) :
    StepDecision A_term A_cont ≃ (A_term ⊕ A_cont) where
  toFun
    | .stop τ => .inl τ
    | .cont a => .inr a
  invFun
    | .inl τ => .stop τ
    | .inr a => .cont a
  left_inv d := by cases d <;> rfl
  right_inv s := by cases s <;> rfl

instance fintypeStepDecision {A_term A_cont : Type u} [Fintype A_term] [Fintype A_cont] :
    Fintype (StepDecision A_term A_cont) :=
  Fintype.ofEquiv (A_term ⊕ A_cont) (stepDecisionEquivSum A_term A_cont).symm

/-- Structured terminal event `(visibleAnswer, semanticStatus, stopReason, terminalCost)`
from Volume I Corollary 2a. -/
structure TerminalEvent (Ans Status Reason Cost : Type u) : Type u where
  answer     : Ans
  semStatus  : Status
  stopReason : Reason
  termCost   : Cost
  deriving DecidableEq

/-- Canonical bijection between `TerminalEvent` and a 4-tuple product. -/
def terminalEventEquivProd (Ans Status Reason Cost : Type u) :
    TerminalEvent Ans Status Reason Cost ≃ (Ans × Status × Reason × Cost) where
  toFun e := (e.answer, e.semStatus, e.stopReason, e.termCost)
  invFun t := ⟨t.1, t.2.1, t.2.2.1, t.2.2.2⟩
  left_inv e := by cases e; rfl
  right_inv t := by rcases t with ⟨_, _, _, _⟩; rfl

instance fintypeTerminalEvent {Ans Status Reason Cost : Type u}
    [Fintype Ans] [Fintype Status] [Fintype Reason] [Fintype Cost] :
    Fintype (TerminalEvent Ans Status Reason Cost) :=
  Fintype.ofEquiv _ (terminalEventEquivProd Ans Status Reason Cost).symm

/-- Finite-horizon stochastic continuation model over extended states `ExtState S M = S × M`
under a fixed continuation policy reading controller memory `m`. -/
structure StochasticContModel (S M O B Adm A_term TermEv A_cont Y Cost : Type u)
    [Fintype S] [Fintype M] [Fintype A_term] [Fintype TermEv]
    [Fintype A_cont] [Fintype Y] [Fintype Cost] where
  visOut     : ExtState S M → O
  remBudget  : ExtState S M → B
  admAct     : ExtState S M → Adm
  policy     : ExtState S M → FinPMF (StepDecision A_term A_cont)
  termKernel : ExtState S M → A_term → FinPMF TermEv
  contKernel : ExtState S M → A_cont → FinPMF (Y × Cost × ExtState S M)

/-- Visible future suffix of up to `r` continuation steps: records at every visited step the
current visible output, remaining budget, admissible action descriptor, chosen decision, and either
the terminal event `(τ, ev)` or the continuation step `(a, y, δ)` followed by the remaining suffix. -/
def VisibleSuffix (O B Adm A_term TermEv A_cont Y Cost : Type u) : ℕ → Type u
  | 0 => O × B × Adm × ((A_term × TermEv) ⊕ A_cont)
  | r + 1 =>
      O × B × Adm ×
        ((A_term × TermEv) ⊕
          (A_cont × Y × Cost × VisibleSuffix O B Adm A_term TermEv A_cont Y Cost r))

instance fintypeVisibleSuffix {O B Adm A_term TermEv A_cont Y Cost : Type u}
    [Fintype O] [Fintype B] [Fintype Adm] [Fintype A_term] [Fintype TermEv]
    [Fintype A_cont] [Fintype Y] [Fintype Cost] :
    ∀ r : ℕ, Fintype (VisibleSuffix O B Adm A_term TermEv A_cont Y Cost r)
  | 0 => by unfold VisibleSuffix; infer_instance
  | r + 1 => by
      haveI := fintypeVisibleSuffix (O := O) (B := B) (Adm := Adm) (A_term := A_term)
        (TermEv := TermEv) (A_cont := A_cont) (Y := Y) (Cost := Cost) r
      unfold VisibleSuffix
      infer_instance

/-- Zero-horizon stop constructor for `VisibleSuffix`. -/
def VisibleSuffix.mkStop0 {O B Adm A_term TermEv A_cont : Type u} (Y Cost : Type u)
    (o : O) (b : B) (adm : Adm) (τ : A_term) (ev : TermEv) :
    VisibleSuffix O B Adm A_term TermEv A_cont Y Cost 0 :=
  (o, b, adm, Sum.inl (τ, ev))

/-- Zero-horizon budget/step exhaustion constructor for `VisibleSuffix`. -/
def VisibleSuffix.mkExhaust0 {O B Adm A_term TermEv A_cont : Type u} (Y Cost : Type u)
    (o : O) (b : B) (adm : Adm) (a : A_cont) :
    VisibleSuffix O B Adm A_term TermEv A_cont Y Cost 0 :=
  (o, b, adm, Sum.inr a)

/-- Positive-horizon immediate stop constructor for `VisibleSuffix`. -/
def VisibleSuffix.mkStopSucc {O B Adm A_term TermEv A_cont Y Cost : Type u} (r : ℕ)
    (o : O) (b : B) (adm : Adm) (τ : A_term) (ev : TermEv) :
    VisibleSuffix O B Adm A_term TermEv A_cont Y Cost (r + 1) :=
  (o, b, adm, Sum.inl (τ, ev))

/-- Positive-horizon continuation constructor for `VisibleSuffix`. -/
def VisibleSuffix.mkContSucc {O B Adm A_term TermEv A_cont Y Cost : Type u} (r : ℕ)
    (o : O) (b : B) (adm : Adm) (a : A_cont) (y : Y) (δ : Cost)
    (tail : VisibleSuffix O B Adm A_term TermEv A_cont Y Cost r) :
    VisibleSuffix O B Adm A_term TermEv A_cont Y Cost (r + 1) :=
  (o, b, adm, Sum.inr (a, y, δ, tail))

/-- Extracts the eventual terminal choice and terminal event (`some (τ, ev)`) from a
`VisibleSuffix`, or `none` if all `r` continuation steps were exhausted without stopping. -/
def VisibleSuffix.terminalOutcome {O B Adm A_term TermEv A_cont Y Cost : Type u} :
    (r : ℕ) → VisibleSuffix O B Adm A_term TermEv A_cont Y Cost r → Option (A_term × TermEv)
  | 0 => fun v ↦
      match v.2.2.2 with
      | .inl tev => some tev
      | .inr _ => none
  | r + 1 => fun v ↦
      match v.2.2.2 with
      | .inl tev => some tev
      | .inr step => VisibleSuffix.terminalOutcome r step.2.2.2

/-- Joint probability distribution of the up-to-`r`-step future visible suffix induced from
extended state `st = (s, m)` under `model`. -/
noncomputable def suffixDist {S M O B Adm A_term TermEv A_cont Y Cost : Type u}
    [Fintype S] [Fintype M] [Fintype O] [Fintype B] [Fintype Adm]
    [Fintype A_term] [Fintype TermEv] [Fintype A_cont] [Fintype Y] [Fintype Cost]
    (model : StochasticContModel S M O B Adm A_term TermEv A_cont Y Cost) :
    ∀ (r : ℕ), ExtState S M → FinPMF (VisibleSuffix O B Adm A_term TermEv A_cont Y Cost r)
  | 0, st =>
      (model.policy st).bind fun dec ↦
        match dec with
        | .stop τ =>
            (model.termKernel st τ).map fun ev ↦
              VisibleSuffix.mkStop0 Y Cost (model.visOut st) (model.remBudget st)
                (model.admAct st) τ ev
        | .cont a =>
            FinPMF.pure
              (VisibleSuffix.mkExhaust0 Y Cost (model.visOut st) (model.remBudget st)
                (model.admAct st) a)
  | r + 1, st =>
      (model.policy st).bind fun dec ↦
        match dec with
        | .stop τ =>
            (model.termKernel st τ).map fun ev ↦
              VisibleSuffix.mkStopSucc r (model.visOut st) (model.remBudget st)
                (model.admAct st) τ ev
        | .cont a =>
            (model.contKernel st a).bind fun ⟨y, δ, st'⟩ ↦
              (suffixDist model r st').map fun tail ↦
                VisibleSuffix.mkContSucc r (model.visOut st) (model.remBudget st)
                  (model.admAct st) a y δ tail

/-- Induced marginal terminal event distribution over up to `r` steps from extended state `st`. -/
noncomputable def terminalDist {S M O B Adm A_term TermEv A_cont Y Cost : Type u}
    [Fintype S] [Fintype M] [Fintype O] [Fintype B] [Fintype Adm]
    [Fintype A_term] [Fintype TermEv] [Fintype A_cont] [Fintype Y] [Fintype Cost]
    (model : StochasticContModel S M O B Adm A_term TermEv A_cont Y Cost)
    (r : ℕ) (st : ExtState S M) : FinPMF (Option (A_term × TermEv)) :=
  (suffixDist model r st).map (VisibleSuffix.terminalOutcome r)

/-- Zero-step bisimulation agreement `R₀` on current visible output, remaining budget,
admissible action set, first-step decision distribution, and terminal choice kernels. -/
def bisimZero {S M O B Adm A_term TermEv A_cont Y Cost : Type u}
    [Fintype S] [Fintype M] [Fintype A_term] [Fintype TermEv]
    [Fintype A_cont] [Fintype Y] [Fintype Cost]
    (model : StochasticContModel S M O B Adm A_term TermEv A_cont Y Cost)
    (st₁ st₂ : ExtState S M) : Prop :=
  model.visOut st₁ = model.visOut st₂ ∧
    model.remBudget st₁ = model.remBudget st₂ ∧
    model.admAct st₁ = model.admAct st₂ ∧
    model.policy st₁ = model.policy st₂ ∧
    ∀ τ : A_term, model.termKernel st₁ τ = model.termKernel st₂ τ

/-- Inductive finite-horizon stochastic bisimulation `Setoid` family `R_r` (`r = 0, 1, ...`)
on extended states `s̃ = (s, m)` (Volume I Corollary 2a / Volume III §I.6):
- `R_0` requires `bisimZero` (identical current output, budget, admissibility, first-step policy
  distribution, and terminal kernels);
- `R_{r+1}` requires `bisimZero` plus identical joint pushforward PMF over
  `(visibleOutcome, stepCost, [nextExtState]_{R_r})` for every continuation action `a : A_cont`. -/
noncomputable def bisimSetoid {S M O B Adm A_term TermEv A_cont Y Cost : Type u}
    [Fintype S] [Fintype M] [Fintype A_term] [Fintype TermEv]
    [Fintype A_cont] [Fintype Y] [Fintype Cost]
    (model : StochasticContModel S M O B Adm A_term TermEv A_cont Y Cost) :
    ℕ → Setoid (ExtState S M)
  | 0 => {
      r := bisimZero model
      iseqv := {
        refl := fun _ ↦ ⟨rfl, rfl, rfl, rfl, fun _ ↦ rfl⟩
        symm := fun ⟨h₁, h₂, h₃, h₄, h₅⟩ ↦
          ⟨h₁.symm, h₂.symm, h₃.symm, h₄.symm, fun τ ↦ (h₅ τ).symm⟩
        trans := fun ⟨h₁, h₂, h₃, h₄, h₅⟩ ⟨g₁, g₂, g₃, g₄, g₅⟩ ↦
          ⟨h₁.trans g₁, h₂.trans g₂, h₃.trans g₃, h₄.trans g₄, fun τ ↦ (h₅ τ).trans (g₅ τ)⟩
      }
    }
  | r + 1 =>
      let prev := bisimSetoid model r
      letI : DecidableRel prev.r := Classical.decRel prev.r
      let proj : Y × Cost × ExtState S M → Y × Cost × Quotient prev :=
        fun ⟨y, δ, st'⟩ ↦ (y, δ, Quotient.mk prev st')
      {
        r := fun st₁ st₂ ↦
          bisimZero model st₁ st₂ ∧
            ∀ a : A_cont, (model.contKernel st₁ a).map proj = (model.contKernel st₂ a).map proj
        iseqv := {
          refl := fun _ ↦ ⟨⟨rfl, rfl, rfl, rfl, fun _ ↦ rfl⟩, fun _ ↦ rfl⟩
          symm := fun ⟨⟨h₁, h₂, h₃, h₄, h₅⟩, hcont⟩ ↦
            ⟨⟨h₁.symm, h₂.symm, h₃.symm, h₄.symm, fun τ ↦ (h₅ τ).symm⟩,
             fun a ↦ (hcont a).symm⟩
          trans := fun ⟨⟨h₁, h₂, h₃, h₄, h₅⟩, hc₁⟩ ⟨⟨g₁, g₂, g₃, g₄, g₅⟩, gc₁⟩ ↦
            ⟨⟨h₁.trans g₁, h₂.trans g₂, h₃.trans g₃, h₄.trans g₄, fun τ ↦ (h₅ τ).trans (g₅ τ)⟩,
             fun a ↦ (hc₁ a).trans (gc₁ a)⟩
        }
      }

/-- Finite-horizon bisimulation relation `(st₁, st₂) ∈ R_r`. -/
def bisimRel {S M O B Adm A_term TermEv A_cont Y Cost : Type u}
    [Fintype S] [Fintype M] [Fintype A_term] [Fintype TermEv]
    [Fintype A_cont] [Fintype Y] [Fintype Cost]
    (model : StochasticContModel S M O B Adm A_term TermEv A_cont Y Cost)
    (r : ℕ) (st₁ st₂ : ExtState S M) : Prop :=
  (bisimSetoid model r).r st₁ st₂

/-- **Corollary 2a (Finite-Horizon Stochastic Continuation Sufficiency with Controller Memory)**:
For every remaining step horizon `r : ℕ` and any two extended states `st₁, st₂ : ExtState S M`,
`bisimRel model r st₁ st₂` (`(st₁, st₂) ∈ R_r`) implies identical joint future visible suffix
distributions `suffixDist model r st₁ = suffixDist model r st₂` and identical terminal event
distributions `terminalDist model r st₁ = terminalDist model r st₂` over up to `r` steps. -/
theorem corollary2a_stochastic_continuation_sufficiency
    {S M O B Adm A_term TermEv A_cont Y Cost : Type u}
    [Fintype S] [Fintype M] [Fintype O] [Fintype B] [Fintype Adm]
    [Fintype A_term] [Fintype TermEv] [Fintype A_cont] [Fintype Y] [Fintype Cost]
    (model : StochasticContModel S M O B Adm A_term TermEv A_cont Y Cost)
    (r : ℕ) {st₁ st₂ : ExtState S M} (hrel : bisimRel model r st₁ st₂) :
    suffixDist model r st₁ = suffixDist model r st₂ ∧
      terminalDist model r st₁ = terminalDist model r st₂ := by
  suffices hsurf : ∀ (k : ℕ) {x₁ x₂ : ExtState S M},
      bisimRel model k x₁ x₂ → suffixDist model k x₁ = suffixDist model k x₂ by
    have hs := hsurf r hrel
    exact ⟨hs, congrArg (fun p ↦ p.map (VisibleSuffix.terminalOutcome r)) hs⟩
  intro k
  induction k with
  | zero =>
      intro x₁ x₂ hx
      rcases hx with ⟨hOut, hBud, hAdm, hPol, hTerm⟩
      unfold suffixDist
      rw [hPol, hOut, hBud, hAdm]
      congr 1
      funext dec
      cases dec with
      | stop τ =>
          dsimp only
          rw [hTerm τ]
      | cont a => rfl
  | succ k ih =>
      intro x₁ x₂ hx
      rcases hx with ⟨⟨hOut, hBud, hAdm, hPol, hTerm⟩, hCont⟩
      classical
      let prev := bisimSetoid model k
      let proj : Y × Cost × ExtState S M → Y × Cost × Quotient prev :=
        fun ⟨y, δ, st'⟩ ↦ (y, δ, Quotient.mk prev st')
      let qSuffix : Quotient prev →
          FinPMF (VisibleSuffix O B Adm A_term TermEv A_cont Y Cost k) :=
        Quotient.lift (suffixDist model k) (fun _ _ h ↦ ih h)
      unfold suffixDist
      rw [hPol, hOut, hBud, hAdm]
      congr 1
      funext dec
      cases dec with
      | stop τ =>
          dsimp only
          rw [hTerm τ]
      | cont a =>
          dsimp only
          let kQuot : Y × Cost × Quotient prev →
              FinPMF (VisibleSuffix O B Adm A_term TermEv A_cont Y Cost (k + 1)) :=
            fun ⟨y, δ, c⟩ ↦
              (qSuffix c).map fun tail ↦
                VisibleSuffix.mkContSucc k (model.visOut x₂) (model.remBudget x₂)
                  (model.admAct x₂) a y δ tail
          have h₁ :
              (model.contKernel x₁ a).bind
                (fun ⟨y, δ, st'⟩ ↦
                  (suffixDist model k st').map fun tail ↦
                    VisibleSuffix.mkContSucc k (model.visOut x₂) (model.remBudget x₂)
                      (model.admAct x₂) a y δ tail) =
              ((model.contKernel x₁ a).map proj).bind kQuot := by
            rw [FinPMF.bind_map]
            rfl
          have h₂ :
              (model.contKernel x₂ a).bind
                (fun ⟨y, δ, st'⟩ ↦
                  (suffixDist model k st').map fun tail ↦
                    VisibleSuffix.mkContSucc k (model.visOut x₂) (model.remBudget x₂)
                      (model.admAct x₂) a y δ tail) =
              ((model.contKernel x₂ a).map proj).bind kQuot := by
            rw [FinPMF.bind_map]
            rfl
          have hCont_a : (model.contKernel x₁ a).map proj = (model.contKernel x₂ a).map proj :=
            hCont a
          rw [h₁, h₂, hCont_a]

/-- Counterexample C30 model: single underlying system state `S = Unit`, 1-bit controller memory
`M = Bool`, two zero-cost continuation actions `A_cont = Bool` (`false = a₀`, `true = a₁`) with
identical system dynamics, and a memory-reading policy selecting `.cont m` deterministically. -/
noncomputable def c30Model :
    StochasticContModel Unit Bool Unit Unit Unit Unit Unit Bool Unit Unit where
  visOut _ := ()
  remBudget _ := ()
  admAct _ := ()
  policy st := FinPMF.pure (.cont st.2)
  termKernel _ _ := FinPMF.pure ()
  contKernel st _ := FinPMF.pure ((), (), ((), st.2))

/-- **Counterexample C30 (Omitting Controller Memory Breaks Suffix Distribution Equality)**:
Extended states `st₀ = ((), false)` and `st₁ = ((), true)` share the exact same underlying system
state `()`, current visible output, remaining budget, admissible actions, terminal kernel, and
underlying system-state transition distribution for every action `a : Bool`; yet because controller
memory `m` differs (`false ≠ true`), `(st₀, st₁) ∉ R₁` and their 1-step visible suffix distributions
strictly disagree (`suffixDist c30Model 1 st₀ ≠ suffixDist c30Model 1 st₁`). -/
theorem c30_omitting_controller_memory_breaks_suffix_dist :
    let st₀ : ExtState Unit Bool := ((), false)
    let st₁ : ExtState Unit Bool := ((), true)
    st₀.1 = st₁.1 ∧
      c30Model.visOut st₀ = c30Model.visOut st₁ ∧
      c30Model.remBudget st₀ = c30Model.remBudget st₁ ∧
      c30Model.admAct st₀ = c30Model.admAct st₁ ∧
      (∀ a : Bool,
        (c30Model.contKernel st₀ a).map (fun ⟨y, δ, next⟩ ↦ (y, δ, next.1)) =
          (c30Model.contKernel st₁ a).map (fun ⟨y, δ, next⟩ ↦ (y, δ, next.1))) ∧
      ¬ bisimRel c30Model 1 st₀ st₁ ∧
      suffixDist c30Model 1 st₀ ≠ suffixDist c30Model 1 st₁ := by
  dsimp only
  refine ⟨rfl, rfl, rfl, rfl, ?_, ?_, ?_⟩
  · intro a
    simp [c30Model, FinPMF.map, FinPMF.pure_bind]
  · intro hrel
    have hpol := hrel.1.2.2.2.1
    have hprob := congrArg (fun p ↦ p.prob (.cont false)) hpol
    simp [c30Model, FinPMF.pure_prob] at hprob
  · intro hEq
    let target : VisibleSuffix Unit Unit Unit Unit Unit Bool Unit Unit 1 :=
      VisibleSuffix.mkContSucc 0 () () () false () ()
        (VisibleSuffix.mkExhaust0 Unit Unit () () () false)
    have hprob := congrArg (fun p ↦ p.prob target) hEq
    have hp₀ : (suffixDist c30Model 1 ((), false)).prob target = 1 := by
      classical
      simp only [suffixDist, c30Model, FinPMF.map, FinPMF.pure_bind]
      rw [FinPMF.pure_prob]
      simp [target]
    have hp₁ : (suffixDist c30Model 1 ((), true)).prob target = 0 := by
      classical
      simp only [suffixDist, c30Model, FinPMF.map, FinPMF.pure_bind]
      rw [FinPMF.pure_prob]
      have hne : target ≠
          VisibleSuffix.mkContSucc 0 () () () true () ()
            (VisibleSuffix.mkExhaust0 Unit Unit () () () true) := by
        intro h
        have hsum : (Sum.inr (false, (), (), VisibleSuffix.mkExhaust0 Unit Unit () () () false) :
            (Unit × Unit) ⊕ (Bool × Unit × Unit × VisibleSuffix Unit Unit Unit Unit Unit Bool Unit Unit 0)) =
          Sum.inr (true, (), (), VisibleSuffix.mkExhaust0 Unit Unit () () () true) :=
          congrArg (fun v ↦ v.2.2.2) h
        simp at hsum
      simp [hne]
    rw [hp₀, hp₁] at hprob
    norm_num at hprob

/-! ### Horizon-`0` Terminal-Decision Completeness Specialization (Corollary 2a) -/

/-- Associativity of discrete Markov kernel composition `FinPMF.bind`. -/
lemma FinPMF.bind_assoc {α β γ : Type*} [Fintype α] [Fintype β] [Fintype γ]
    (p : FinPMF α) (k₁ : α → FinPMF β) (k₂ : β → FinPMF γ) :
    (p.bind k₁).bind k₂ = p.bind (fun a ↦ (k₁ a).bind k₂) := by
  ext c
  simp only [FinPMF.bind, Finset.sum_mul, Finset.mul_sum, mul_assoc]
  exact Finset.sum_comm

/-- Sum decomposition over `StepDecision A_term A_cont` into `.stop` and `.cont` branches. -/
lemma sum_stepDecision {A_term A_cont : Type u} [Fintype A_term] [Fintype A_cont]
    (g : StepDecision A_term A_cont → ℝ) :
    (∑ d : StepDecision A_term A_cont, g d) =
      (∑ τ : A_term, g (.stop τ)) + ∑ a : A_cont, g (.cont a) := by
  rw [← (stepDecisionEquivSum A_term A_cont).symm.sum_comp, Fintype.sum_sum_type]
  rfl

/-- Horizon-`0` terminal admissibility: at remaining horizon `0`, continuation steps `.cont a` carry
zero probability mass (`∀ a, p(.cont a) = 0`), permitting only terminal decisions `.stop τ`. -/
def PermitsOnlyStop {A_term A_cont : Type u} [Fintype A_term] [Fintype A_cont]
    (p : FinPMF (StepDecision A_term A_cont)) : Prop :=
  ∀ a : A_cont, p.prob (.cont a) = 0

/-- `PermitsOnlyStop p` holds if and only if `100%` of the policy's decision mass lies on `.stop τ`. -/
theorem permitsOnlyStop_iff_sum_stop_eq_one {A_term A_cont : Type u}
    [Fintype A_term] [Fintype A_cont]
    (p : FinPMF (StepDecision A_term A_cont)) :
    PermitsOnlyStop p ↔ (∑ τ : A_term, p.prob (.stop τ)) = 1 := by
  have htot : (∑ τ : A_term, p.prob (.stop τ)) + (∑ a : A_cont, p.prob (.cont a)) = 1 := by
    rw [← sum_stepDecision p.prob]
    exact p.sum_eq_one
  have hzero_iff :
      (∑ a : A_cont, p.prob (.cont a)) = 0 ↔ ∀ a : A_cont, p.prob (.cont a) = 0 := by
    rw [Finset.sum_eq_zero_iff_of_nonneg (fun a _ ↦ p.nonneg (.cont a))]
    simp
  unfold PermitsOnlyStop
  rw [← hzero_iff]
  constructor <;> intro h <;> linarith

/-- Any terminal-only decision policy `termPol : FinPMF A_term` lifted via `StepDecision.stop`
automatically satisfies `PermitsOnlyStop`. -/
theorem permitsOnlyStop_map_stop {A_term A_cont : Type u}
    [Fintype A_term] [Fintype A_cont] (termPol : FinPMF A_term) :
    PermitsOnlyStop (termPol.map (StepDecision.stop (A_cont := A_cont))) := by
  classical
  intro a
  simp [FinPMF.map, FinPMF.bind, FinPMF.pure_prob]

/-- Exact zero-step terminal-event joint distribution `Pr(τ, ev) = Pr(stop τ) * K_term(ev | st, τ)`
of Volume I Corollary 2a / Volume III §I.6 when `PermitsOnlyStop (model.policy st)`. -/
def zeroStepTerminalEventPMF {S M O B Adm A_term TermEv A_cont Y Cost : Type u}
    [Fintype S] [Fintype M] [Fintype A_term] [Fintype TermEv]
    [Fintype A_cont] [Fintype Y] [Fintype Cost]
    (model : StochasticContModel S M O B Adm A_term TermEv A_cont Y Cost)
    (st : ExtState S M) (hstop : PermitsOnlyStop (model.policy st)) :
    FinPMF (A_term × TermEv) where
  prob tev := (model.policy st).prob (.stop tev.1) * (model.termKernel st tev.1).prob tev.2
  nonneg tev := mul_nonneg ((model.policy st).nonneg _) ((model.termKernel st tev.1).nonneg _)
  sum_eq_one := by
    rw [Fintype.sum_prod_type]
    have hinner : ∀ τ : A_term,
        (∑ ev : TermEv, (model.policy st).prob (.stop τ) * (model.termKernel st τ).prob ev) =
          (model.policy st).prob (.stop τ) := by
      intro τ
      rw [← Finset.mul_sum, (model.termKernel st τ).sum_eq_one, mul_one]
    simp_rw [hinner]
    exact (permitsOnlyStop_iff_sum_stop_eq_one (model.policy st)).mp hstop

/-- **Corollary 2a (Horizon-`0` Terminal-Decision Completeness Specialization)**:
When horizon `0` permits only terminal actions `.stop τ` (`PermitsOnlyStop (model.policy st)`):
1. Step exhaustion has zero probability: `(terminalDist model 0 st).prob none = 0`;
2. `terminalOutcome` puts `100%` probability mass on `some (τ, ev)`:
   `∑ tev : A_term × TermEv, (terminalDist model 0 st).prob (some tev) = 1`;
3. `(terminalDist model 0 st).prob (some (τ, ev))` matches the exact zero-step terminal-event kernel
   `(model.policy st).prob (.stop τ) * (model.termKernel st τ).prob ev` (equivalently
   `terminalDist model 0 st = (zeroStepTerminalEventPMF model st hstop).map Option.some`);
4. Any `bisimRel model 0 st₁ st₂` preserves `PermitsOnlyStop` and induces identical zero-step
   terminal-event kernels `zeroStepTerminalEventPMF`. -/
theorem corollary2a_zero_horizon_terminal_completeness
    {S M O B Adm A_term TermEv A_cont Y Cost : Type u}
    [Fintype S] [Fintype M] [Fintype O] [Fintype B] [Fintype Adm]
    [Fintype A_term] [Fintype TermEv] [Fintype A_cont] [Fintype Y] [Fintype Cost]
    (model : StochasticContModel S M O B Adm A_term TermEv A_cont Y Cost)
    (st : ExtState S M) (hstop : PermitsOnlyStop (model.policy st)) :
    (terminalDist model 0 st).prob none = 0 ∧
      (∑ tev : A_term × TermEv, (terminalDist model 0 st).prob (some tev)) = 1 ∧
      (∀ (τ : A_term) (ev : TermEv),
        (terminalDist model 0 st).prob (some (τ, ev)) =
          (model.policy st).prob (.stop τ) * (model.termKernel st τ).prob ev) ∧
      terminalDist model 0 st = (zeroStepTerminalEventPMF model st hstop).map Option.some ∧
      (∀ {st₂ : ExtState S M}, bisimRel model 0 st st₂ →
        ∃ hstop₂ : PermitsOnlyStop (model.policy st₂),
          zeroStepTerminalEventPMF model st hstop =
            zeroStepTerminalEventPMF model st₂ hstop₂) := by
  classical
  have hterm_push :
      terminalDist model 0 st = (zeroStepTerminalEventPMF model st hstop).map Option.some := by
    unfold terminalDist suffixDist FinPMF.map
    rw [FinPMF.bind_assoc]
    ext opt
    change (∑ d : StepDecision A_term A_cont, (model.policy st).prob d * _) =
      ∑ tev : A_term × TermEv, (zeroStepTerminalEventPMF model st hstop).prob tev *
        (FinPMF.pure (some tev)).prob opt
    rw [sum_stepDecision]
    have hcont_zero :
        (∑ a : A_cont, (model.policy st).prob (.cont a) *
          ((FinPMF.pure
            (VisibleSuffix.mkExhaust0 Y Cost (model.visOut st) (model.remBudget st)
              (model.admAct st) a)).bind
            (fun a_1 ↦ FinPMF.pure (VisibleSuffix.terminalOutcome 0 a_1))).prob opt) = 0 :=
      Finset.sum_eq_zero fun a _ ↦ by rw [hstop a, zero_mul]
    rw [hcont_zero, add_zero]
    have hstop_branch : ∀ τ : A_term,
        (((model.termKernel st τ).bind fun a ↦
            FinPMF.pure
              (VisibleSuffix.mkStop0 (A_cont := A_cont) Y Cost (model.visOut st) (model.remBudget st)
                (model.admAct st) τ a)).bind
          fun a ↦ FinPMF.pure (VisibleSuffix.terminalOutcome 0 a)).prob opt =
        ∑ ev : TermEv, (model.termKernel st τ).prob ev *
          (if opt = some (τ, ev) then (1 : ℝ) else 0) := by
      intro τ
      rw [FinPMF.bind_assoc]
      change (∑ ev : TermEv, (model.termKernel st τ).prob ev * _) = _
      refine Finset.sum_congr rfl fun ev _ ↦ ?_
      simpa only [FinPMF.pure_prob, VisibleSuffix.terminalOutcome, VisibleSuffix.mkStop0] using congrArg
        (fun μ : FinPMF (Option (A_term × TermEv)) ↦ (model.termKernel st τ).prob ev * μ.prob opt)
        (FinPMF.pure_bind
          (VisibleSuffix.mkStop0 (A_cont := A_cont) Y Cost (model.visOut st)
            (model.remBudget st) (model.admAct st) τ ev)
          (fun a ↦ FinPMF.pure (VisibleSuffix.terminalOutcome 0 a)))
    simp_rw [hstop_branch, Finset.mul_sum, ← mul_assoc]
    rw [Fintype.sum_prod_type]
    refine Finset.sum_congr rfl fun τ _ ↦ Finset.sum_congr rfl fun ev _ ↦ ?_
    simp [zeroStepTerminalEventPMF, FinPMF.pure_prob]
  have hnone : (terminalDist model 0 st).prob none = 0 := by
    rw [hterm_push]
    simp [FinPMF.map, FinPMF.bind, FinPMF.pure_prob]
  have hexact : ∀ (τ : A_term) (ev : TermEv),
      (terminalDist model 0 st).prob (some (τ, ev)) =
        (model.policy st).prob (.stop τ) * (model.termKernel st τ).prob ev := by
    intro τ ev
    rw [hterm_push]
    simp only [FinPMF.map, FinPMF.bind, FinPMF.pure_prob, zeroStepTerminalEventPMF]
    rw [← Finset.add_sum_erase Finset.univ _ (Finset.mem_univ (τ, ev))]
    have herase :
        ∑ p ∈ Finset.univ.erase (τ, ev),
          (model.policy st).prob (.stop p.1) * (model.termKernel st p.1).prob p.2 *
            (if some (τ, ev) = some p then (1 : ℝ) else 0) = 0 := by
      refine Finset.sum_eq_zero fun p hp ↦ ?_
      have hne : (τ, ev) ≠ p := Ne.symm (Finset.mem_erase.mp hp).1
      simp [hne]
    rw [herase, add_zero]
    simp
  have hsum_some :
      (∑ tev : A_term × TermEv, (terminalDist model 0 st).prob (some tev)) = 1 := by
    have hcongr :
        (∑ tev : A_term × TermEv, (terminalDist model 0 st).prob (some tev)) =
        ∑ tev : A_term × TermEv, (zeroStepTerminalEventPMF model st hstop).prob tev :=
      Finset.sum_congr rfl fun ⟨τ, ev⟩ _ ↦ hexact τ ev
    rw [hcongr]
    exact (zeroStepTerminalEventPMF model st hstop).sum_eq_one
  refine ⟨hnone, hsum_some, hexact, hterm_push, ?_⟩
  intro st₂ hrel
  rcases hrel with ⟨_, _, _, hpol, htermK⟩
  have hstop₂ : PermitsOnlyStop (model.policy st₂) := hpol ▸ hstop
  refine ⟨hstop₂, ?_⟩
  ext ⟨τ, ev⟩
  simp [zeroStepTerminalEventPMF, hpol, htermK τ]

end Corollary2a

end AlayaFormal.OnlineState
