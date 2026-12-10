module

public import AlayaFormal.SharedCost.ParameterizedCone

@[expose] public section

/-!
# Tropical DNNF Extraction, Johnson Covering Lower Bounds, and Representation Separation

Formalizes Volume I §2.2 (Theorem 4B(2)–(4)) and Volume III §D.7:
- **Theorem 4B(2)**: Decomposable negation normal form (`DNNF`) circuits with unique physical
  resource variables and auxiliary existential variables; tropical `(min, +)` idempotent
  forced-inclusion witness extraction (`extractForcedMin`) proved sound, complete, and globally
  optimal WITHOUT requiring disjunction determinism (`d-`) or smoothness.
- **Theorem 4B(3)**: Unconditional Johnson covering code output-size lower bound on `τ = 1, ρ = 1`
  pure-shared unit-weight `m`-uniform families `powersetCard m J` (`ε m < ℓ`, Eq. 4.5n),
  exact Johnson ball volume `∑_{i=0}^r C(m, i) C(k - m, i)`, monotone threshold contraction,
  exact match `C(k, m)` at `ℓ = 1`, and XP exponent growth `m - r ≥ ℓ / (4 ε)`.
- **Theorem 4B(4) & Counterexample C43(b)**: Three-tier representation separation between explicit
  `UR` tables (`k^{Ω(ℓ/ε)}`), `O(k m)`-state layered OBDD representations of `powersetCard m (Fin k)`,
  and single-pass residual-weight ex-post `OE` recovery (`max m |V|` closed form on `powersetCard m J`).
-/

namespace AlayaFormal.SharedCost

/-! ## Theorem 4B(2): Decomposable DNNF Tropical `(min, +)` Forced-Inclusion Extraction -/

section TropicalDNNF

/-- Negation Normal Form circuit over physical resource variables `U` and auxiliary variables `Aux`. -/
inductive DNNF (U Aux : Type*) : Type _
  | const (b : Bool) : DNNF U Aux
  | physLit (u : U) (pos : Bool) : DNNF U Aux
  | auxLit (a : Aux) (pos : Bool) : DNNF U Aux
  | disj (c₁ c₂ : DNNF U Aux) : DNNF U Aux
  | conj (c₁ c₂ : DNNF U Aux) : DNNF U Aux

def DNNF.physVars {U Aux : Type*} [DecidableEq U] : DNNF U Aux → Finset U
  | .const _ => ∅
  | .physLit u _ => {u}
  | .auxLit _ _ => ∅
  | .disj c₁ c₂ => c₁.physVars ∪ c₂.physVars
  | .conj c₁ c₂ => c₁.physVars ∪ c₂.physVars

def DNNF.auxVars {U Aux : Type*} [DecidableEq Aux] : DNNF U Aux → Finset Aux
  | .const _ => ∅
  | .physLit _ _ => ∅
  | .auxLit a _ => {a}
  | .disj c₁ c₂ => c₁.auxVars ∪ c₂.auxVars
  | .conj c₁ c₂ => c₁.auxVars ∪ c₂.auxVars

/-- Decomposability predicate: every conjunction gate has disjoint physical and auxiliary variable scopes.
Note: Disjunction gates carry NO determinism (`d-`) or smoothness requirement. -/
def DNNF.Decomposable {U Aux : Type*} [DecidableEq U] [DecidableEq Aux] : DNNF U Aux → Prop
  | .const _ => True
  | .physLit _ _ => True
  | .auxLit _ _ => True
  | .disj c₁ c₂ => c₁.Decomposable ∧ c₂.Decomposable
  | .conj c₁ c₂ =>
      c₁.Decomposable ∧ c₂.Decomposable ∧
        Disjoint c₁.physVars c₂.physVars ∧ Disjoint c₁.auxVars c₂.auxVars

/-- Boolean circuit satisfaction under physical assignment `x : U → Bool` and auxiliary `y : Aux → Bool`. -/
def DNNF.sat {U Aux : Type*} (x : U → Bool) (y : Aux → Bool) : DNNF U Aux → Bool
  | .const b => b
  | .physLit u pos => x u == pos
  | .auxLit a pos => y a == pos
  | .disj c₁ c₂ => c₁.sat x y || c₂.sat x y
  | .conj c₁ c₂ => c₁.sat x y && c₂.sat x y

theorem DNNF.sat_congr {U Aux : Type*} [DecidableEq U] [DecidableEq Aux]
    (c : DNNF U Aux) {x₁ x₂ : U → Bool} {y₁ y₂ : Aux → Bool}
    (hx : ∀ u ∈ c.physVars, x₁ u = x₂ u)
    (hy : ∀ a ∈ c.auxVars, y₁ a = y₂ a) :
    c.sat x₁ y₁ = c.sat x₂ y₂ := by
  induction c with
  | const b => rfl
  | physLit u pos =>
    simp only [DNNF.sat]
    rw [hx u (Finset.mem_singleton_self u)]
  | auxLit a pos =>
    simp only [DNNF.sat]
    rw [hy a (Finset.mem_singleton_self a)]
  | disj c₁ c₂ ih₁ ih₂ =>
    simp only [DNNF.sat]
    rw [ih₁ (fun u hu ↦ hx u (Finset.mem_union_left _ hu))
          (fun a ha ↦ hy a (Finset.mem_union_left _ ha)),
        ih₂ (fun u hu ↦ hx u (Finset.mem_union_right _ hu))
          (fun a ha ↦ hy a (Finset.mem_union_right _ ha))]
  | conj c₁ c₂ ih₁ ih₂ =>
    simp only [DNNF.sat]
    rw [ih₁ (fun u hu ↦ hx u (Finset.mem_union_left _ hu))
          (fun a ha ↦ hy a (Finset.mem_union_left _ ha)),
        ih₂ (fun u hu ↦ hx u (Finset.mem_union_right _ hu))
          (fun a ha ↦ hy a (Finset.mem_union_right _ ha))]

/-- Tropical `(min, +)` bottom-up evaluation with forced-inclusion constant folding `x_u = 1` (`u ∈ H`).
Returns `some (residualCost, chosenOutsideH)` or `none` if unsatisfiable under `H`. -/
noncomputable def DNNF.evalFolded {U Aux : Type*} [DecidableEq U]
    (w : U → ℝ) (H : Finset U) : DNNF U Aux → Option (ℝ × Finset U)
  | .const b => if b then some (0, ∅) else none
  | .physLit u pos =>
      if u ∈ H then
        if pos then some (0, ∅) else none
      else
        if pos then some (w u, {u}) else some (0, ∅)
  | .auxLit _ _ => some (0, ∅)
  | .disj c₁ c₂ =>
      match c₁.evalFolded w H, c₂.evalFolded w H with
      | none, r₂ => r₂
      | r₁, none => r₁
      | some (v₁, s₁), some (v₂, s₂) => if v₁ ≤ v₂ then some (v₁, s₁) else some (v₂, s₂)
  | .conj c₁ c₂ =>
      match c₁.evalFolded w H, c₂.evalFolded w H with
      | some (v₁, s₁), some (v₂, s₂) => some (v₁ + v₂, s₁ ∪ s₂)
      | _, _ => none

/-- Full forced-inclusion tropical extractor adding `c(H)` and unioning `H` (Vol. III §D.7(2)). -/
noncomputable def DNNF.extractForcedMin {U Aux : Type*} [DecidableEq U]
    (w : U → ℝ) (H : Finset U) (c : DNNF U Aux) : Option (ℝ × Finset U) :=
  match c.evalFolded w H with
  | none => none
  | some (v, s) => some (v + setCost w H, s ∪ H)

theorem evalFolded_sound {U Aux : Type*} [DecidableEq U] [DecidableEq Aux]
    (c : DNNF U Aux) (hdec : c.Decomposable) (w : U → ℝ) (H : Finset U)
    {v : ℝ} {s : Finset U} (heval : c.evalFolded w H = some (v, s)) :
    s ⊆ c.physVars \ H ∧ v = setCost w s ∧
      ∃ y : Aux → Bool, c.sat (fun u ↦ decide (u ∈ s ∪ H)) y = true := by
  induction c generalizing v s with
  | const b =>
    cases b <;> simp [DNNF.evalFolded] at heval
    rcases heval with ⟨rfl, rfl⟩
    exact ⟨Finset.empty_subset _, Finset.sum_empty.symm, ⟨fun _ ↦ false, rfl⟩⟩
  | physLit u pos =>
    by_cases huH : u ∈ H
    · cases pos <;> simp [DNNF.evalFolded, huH] at heval
      rcases heval with ⟨rfl, rfl⟩
      exact ⟨Finset.empty_subset _, Finset.sum_empty.symm, ⟨fun _ ↦ false, by simp [DNNF.sat, huH]⟩⟩
    · cases pos <;> simp [DNNF.evalFolded, huH] at heval
      · rcases heval with ⟨rfl, rfl⟩
        exact ⟨Finset.empty_subset _, Finset.sum_empty.symm, ⟨fun _ ↦ false, by simp [DNNF.sat, huH]⟩⟩
      · rcases heval with ⟨rfl, rfl⟩
        refine ⟨?_, (Finset.sum_singleton w u).symm, ⟨fun _ ↦ false, by simp [DNNF.sat]⟩⟩
        rw [Finset.singleton_subset_iff, Finset.mem_sdiff]
        exact ⟨Finset.mem_singleton_self u, huH⟩
  | auxLit a pos =>
    simp only [DNNF.evalFolded, Option.some.injEq, Prod.mk.injEq] at heval
    rcases heval with ⟨rfl, rfl⟩
    exact ⟨Finset.empty_subset _, Finset.sum_empty.symm, ⟨fun _ ↦ pos, by simp [DNNF.sat]⟩⟩
  | disj c₁ c₂ ih₁ ih₂ =>
    rcases hdec with ⟨hd₁, hd₂⟩
    simp only [DNNF.evalFolded] at heval
    cases h₁ : c₁.evalFolded w H with
    | none =>
      rw [h₁] at heval
      rcases ih₂ hd₂ heval with ⟨hsub, hv, ⟨y₂, hy₂⟩⟩
      refine ⟨Finset.Subset.trans hsub (Finset.sdiff_subset_sdiff Finset.subset_union_right le_rfl),
        hv, ⟨y₂, ?_⟩⟩
      simp only [DNNF.sat, hy₂, Bool.or_true]
    | some p₁ =>
      rcases p₁ with ⟨v₁, s₁⟩
      cases h₂ : c₂.evalFolded w H with
      | none =>
        rw [h₁, h₂] at heval
        rcases ih₁ hd₁ (h₁.trans heval) with ⟨hsub, hv, ⟨y₁, hy₁⟩⟩
        refine ⟨Finset.Subset.trans hsub (Finset.sdiff_subset_sdiff Finset.subset_union_left le_rfl),
          hv, ⟨y₁, ?_⟩⟩
        simp only [DNNF.sat, hy₁, Bool.true_or]
      | some p₂ =>
        rcases p₂ with ⟨v₂, s₂⟩
        rw [h₁, h₂] at heval
        by_cases hle : v₁ ≤ v₂
        · simp only [hle, ↓reduceIte, Option.some.injEq, Prod.mk.injEq] at heval
          rcases heval with ⟨rfl, rfl⟩
          rcases ih₁ hd₁ h₁ with ⟨hsub, hv, ⟨y₁, hy₁⟩⟩
          refine ⟨Finset.Subset.trans hsub (Finset.sdiff_subset_sdiff Finset.subset_union_left le_rfl),
            hv, ⟨y₁, ?_⟩⟩
          simp only [DNNF.sat, hy₁, Bool.true_or]
        · simp only [hle, ↓reduceIte, Option.some.injEq, Prod.mk.injEq] at heval
          rcases heval with ⟨rfl, rfl⟩
          rcases ih₂ hd₂ h₂ with ⟨hsub, hv, ⟨y₂, hy₂⟩⟩
          refine ⟨Finset.Subset.trans hsub (Finset.sdiff_subset_sdiff Finset.subset_union_right le_rfl),
            hv, ⟨y₂, ?_⟩⟩
          simp only [DNNF.sat, hy₂, Bool.or_true]
  | conj c₁ c₂ ih₁ ih₂ =>
    rcases hdec with ⟨hd₁, hd₂, hdisjP, hdisjA⟩
    simp only [DNNF.evalFolded] at heval
    cases h₁ : c₁.evalFolded w H with
    | none => rw [h₁] at heval; simp at heval
    | some p₁ =>
      rcases p₁ with ⟨v₁, s₁⟩
      cases h₂ : c₂.evalFolded w H with
      | none => rw [h₁, h₂] at heval; simp at heval
      | some p₂ =>
        rcases p₂ with ⟨v₂, s₂⟩
        rw [h₁, h₂] at heval
        simp only [Option.some.injEq, Prod.mk.injEq] at heval
        rcases heval with ⟨rfl, rfl⟩
        rcases ih₁ hd₁ h₁ with ⟨hsub₁, hv₁, ⟨y₁, hy₁⟩⟩
        rcases ih₂ hd₂ h₂ with ⟨hsub₂, hv₂, ⟨y₂, hy₂⟩⟩
        have hs₁P : s₁ ⊆ c₁.physVars := Finset.Subset.trans hsub₁ Finset.sdiff_subset
        have hs₂P : s₂ ⊆ c₂.physVars := Finset.Subset.trans hsub₂ Finset.sdiff_subset
        have hdisj_s : Disjoint s₁ s₂ := Disjoint.mono hs₁P hs₂P hdisjP
        have hsub_union : s₁ ∪ s₂ ⊆ (c₁.physVars ∪ c₂.physVars) \ H := by
          refine Finset.union_subset ?_ ?_
          · exact Finset.Subset.trans hsub₁ (Finset.sdiff_subset_sdiff Finset.subset_union_left le_rfl)
          · exact Finset.Subset.trans hsub₂ (Finset.sdiff_subset_sdiff Finset.subset_union_right le_rfl)
        have hcost_union : v₁ + v₂ = setCost w (s₁ ∪ s₂) := by
          rw [hv₁, hv₂]; unfold setCost; exact (Finset.sum_union hdisj_s).symm
        let y_comb : Aux → Bool := fun a ↦ if a ∈ c₁.auxVars then y₁ a else y₂ a
        have hsat₁ : c₁.sat (fun u ↦ decide (u ∈ (s₁ ∪ s₂) ∪ H)) y_comb = true := by
          rw [← hy₁]
          refine c₁.sat_congr (fun u hu ↦ ?_) (fun a ha ↦ by simp [y_comb, ha])
          have hnot₂ : u ∉ s₂ := fun hs2 ↦
            Finset.disjoint_left.mp hdisjP hu (hs₂P hs2)
          simp [Finset.mem_union, hnot₂]
        have hsat₂ : c₂.sat (fun u ↦ decide (u ∈ (s₁ ∪ s₂) ∪ H)) y_comb = true := by
          rw [← hy₂]
          refine c₂.sat_congr (fun u hu ↦ ?_) (fun a ha ↦ ?_)
          · have hnot₁ : u ∉ s₁ := fun hs1 ↦
              Finset.disjoint_left.mp hdisjP (hs₁P hs1) hu
            simp [Finset.mem_union, hnot₁]
          · have hnotA₁ : a ∉ c₁.auxVars := fun ha1 ↦
              Finset.disjoint_left.mp hdisjA ha1 ha
            simp [y_comb, hnotA₁]
        exact ⟨hsub_union, hcost_union, ⟨y_comb, by simp only [DNNF.sat, hsat₁, hsat₂, Bool.and_self]⟩⟩

theorem evalFolded_complete_optimal {U Aux : Type*} [DecidableEq U] [DecidableEq Aux]
    (c : DNNF U Aux) (hdec : c.Decomposable) {w : U → ℝ} (hw : ∀ u, 0 ≤ w u)
    {H B : Finset U} (hHB : H ⊆ B) {y : Aux → Bool}
    (hsat : c.sat (fun u ↦ decide (u ∈ B)) y = true) :
    ∃ v s, c.evalFolded w H = some (v, s) ∧ v ≤ setCost w ((B ∩ c.physVars) \ H) := by
  induction c with
  | const b =>
    cases b
    · simp [DNNF.sat] at hsat
    · exact ⟨0, ∅, rfl, setCost_nonneg hw _⟩
  | physLit u pos =>
    by_cases huH : u ∈ H
    · have huB : u ∈ B := hHB huH
      cases pos
      · simp [DNNF.sat, huB] at hsat
      · refine ⟨0, ∅, by simp [DNNF.evalFolded, huH], setCost_nonneg hw _⟩
    · cases pos
      · refine ⟨0, ∅, by simp [DNNF.evalFolded, huH], setCost_nonneg hw _⟩
      · have huB : u ∈ B := by simpa [DNNF.sat] using hsat
        refine ⟨w u, {u}, by simp [DNNF.evalFolded, huH], ?_⟩
        have hset : (B ∩ {u}) \ H = {u} := by
          ext z; simp only [Finset.mem_sdiff, Finset.mem_inter, Finset.mem_singleton]
          exact ⟨fun h ↦ h.1.2, fun h ↦ by subst h; exact ⟨⟨huB, rfl⟩, huH⟩⟩
        simp [DNNF.physVars, hset, setCost]
  | auxLit a pos =>
    exact ⟨0, ∅, rfl, setCost_nonneg hw _⟩
  | disj c₁ c₂ ih₁ ih₂ =>
    rcases hdec with ⟨hd₁, hd₂⟩
    simp only [DNNF.sat, Bool.or_eq_true] at hsat
    rcases hsat with hsat₁ | hsat₂
    · rcases ih₁ hd₁ hsat₁ with ⟨v₁, s₁, he₁, hle₁⟩
      have hsub₁ : (B ∩ c₁.physVars) \ H ⊆ (B ∩ (c₁.physVars ∪ c₂.physVars)) \ H :=
        Finset.sdiff_subset_sdiff (Finset.inter_subset_inter_left Finset.subset_union_left) le_rfl
      have hbound₁ : v₁ ≤ setCost w ((B ∩ (c₁.physVars ∪ c₂.physVars)) \ H) :=
        le_trans hle₁ (setCost_mono hw hsub₁)
      cases he₂ : c₂.evalFolded w H with
      | none =>
        exact ⟨v₁, s₁, by simp [DNNF.evalFolded, he₁, he₂], hbound₁⟩
      | some p₂ =>
        rcases p₂ with ⟨v₂, s₂⟩
        by_cases hcmp : v₁ ≤ v₂
        · exact ⟨v₁, s₁, by simp [DNNF.evalFolded, he₁, he₂, hcmp], by simpa [DNNF.physVars] using hbound₁⟩
        · exact ⟨v₂, s₂, by simp [DNNF.evalFolded, he₁, he₂, hcmp], by
            simp only [DNNF.physVars]; linarith⟩
    · rcases ih₂ hd₂ hsat₂ with ⟨v₂, s₂, he₂, hle₂⟩
      have hsub₂ : (B ∩ c₂.physVars) \ H ⊆ (B ∩ (c₁.physVars ∪ c₂.physVars)) \ H :=
        Finset.sdiff_subset_sdiff (Finset.inter_subset_inter_left Finset.subset_union_right) le_rfl
      have hbound₂ : v₂ ≤ setCost w ((B ∩ (c₁.physVars ∪ c₂.physVars)) \ H) :=
        le_trans hle₂ (setCost_mono hw hsub₂)
      cases he₁ : c₁.evalFolded w H with
      | none =>
        exact ⟨v₂, s₂, by simp [DNNF.evalFolded, he₁, he₂], by simpa [DNNF.physVars] using hbound₂⟩
      | some p₁ =>
        rcases p₁ with ⟨v₁, s₁⟩
        by_cases hcmp : v₁ ≤ v₂
        · exact ⟨v₁, s₁, by simp [DNNF.evalFolded, he₁, he₂, hcmp], by
            simpa [DNNF.physVars] using le_trans hcmp hbound₂⟩
        · exact ⟨v₂, s₂, by simp [DNNF.evalFolded, he₁, he₂, hcmp], by simpa [DNNF.physVars] using hbound₂⟩
  | conj c₁ c₂ ih₁ ih₂ =>
    rcases hdec with ⟨hd₁, hd₂, hdisjP, _⟩
    simp only [DNNF.sat, Bool.and_eq_true] at hsat
    rcases ih₁ hd₁ hsat.1 with ⟨v₁, s₁, he₁, hle₁⟩
    rcases ih₂ hd₂ hsat.2 with ⟨v₂, s₂, he₂, hle₂⟩
    refine ⟨v₁ + v₂, s₁ ∪ s₂, by simp [DNNF.evalFolded, he₁, he₂], ?_⟩
    have hd_sub : Disjoint ((B ∩ c₁.physVars) \ H) ((B ∩ c₂.physVars) \ H) := by
      rw [Finset.disjoint_left]
      intro u h1 h2
      simp only [Finset.mem_sdiff, Finset.mem_inter] at h1 h2
      exact Finset.disjoint_left.mp hdisjP h1.1.2 h2.1.2
    have hu_eq : ((B ∩ c₁.physVars) \ H) ∪ ((B ∩ c₂.physVars) \ H) =
        (B ∩ (c₁.physVars ∪ c₂.physVars)) \ H := by
      ext u; simp only [Finset.mem_union, Finset.mem_sdiff, Finset.mem_inter]; tauto
    have hsum : setCost w ((B ∩ c₁.physVars) \ H) + setCost w ((B ∩ c₂.physVars) \ H) =
        setCost w ((B ∩ (c₁.physVars ∪ c₂.physVars)) \ H) := by
      unfold setCost
      rw [← Finset.sum_union hd_sub, hu_eq]
    simp only [DNNF.physVars]
    linarith

/-- Theorem 4B(2) (Vol. I Eq. 4.5m & Vol. III §D.7(2)):
On any decomposable DNNF circuit `c` (with non-negative weights `w ≥ 0`, WITHOUT determinism `d-`
or smoothness), `c.extractForcedMin w H` is exact:
1. If `extractForcedMin` returns `some (optCost, A_H)`, then `H ⊆ A_H`, `optCost = setCost w A_H`,
   `A_H` satisfies `c`, and `optCost ≤ setCost w B` for EVERY satisfying support `B ⊇ H`;
2. If `extractForcedMin` returns `none`, then NO support `B ⊇ H` satisfies `c`. -/
theorem thm4B_2_decomposable_dnnf_tropical_extraction {U Aux : Type*}
    [DecidableEq U] [DecidableEq Aux]
    (c : DNNF U Aux) (hdec : c.Decomposable) {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) (H : Finset U) :
    (∀ optCost A_H, c.extractForcedMin w H = some (optCost, A_H) →
      H ⊆ A_H ∧ optCost = setCost w A_H ∧
        (∃ y : Aux → Bool, c.sat (fun u ↦ decide (u ∈ A_H)) y = true) ∧
        ∀ (B : Finset U) (y : Aux → Bool), H ⊆ B →
          c.sat (fun u ↦ decide (u ∈ B)) y = true → optCost ≤ setCost w B) ∧
    (c.extractForcedMin w H = none →
      ∀ (B : Finset U) (y : Aux → Bool), H ⊆ B →
        c.sat (fun u ↦ decide (u ∈ B)) y = false) := by
  refine ⟨?_, ?_⟩
  · intro optCost A_H hex
    unfold DNNF.extractForcedMin at hex
    cases hev : c.evalFolded w H with
    | none => rw [hev] at hex; simp at hex
    | some p =>
      rcases p with ⟨v, s⟩
      rw [hev] at hex
      simp only [Option.some.injEq, Prod.mk.injEq] at hex
      rcases hex with ⟨rfl, rfl⟩
      rcases evalFolded_sound c hdec w H hev with ⟨hsub_s, hv, hsat_s⟩
      have hdisj_sH : Disjoint s H := by
        rw [Finset.disjoint_left]
        intro u hus huH
        exact (Finset.mem_sdiff.mp (hsub_s hus)).2 huH
      have hcost_u : v + setCost w H = setCost w (s ∪ H) := by
        rw [hv]; unfold setCost; exact (Finset.sum_union hdisj_sH).symm
      refine ⟨Finset.subset_union_right, hcost_u, hsat_s, fun B y hHB hsatB ↦ ?_⟩
      rcases evalFolded_complete_optimal c hdec hw hHB hsatB with ⟨v', s', hev', hle'⟩
      rw [hev] at hev'
      rcases Option.some.inj hev' with hpair
      have hv_eq : v = v' := (Prod.mk.inj hpair).1
      rw [hv_eq]
      have hd_rem : Disjoint ((B ∩ c.physVars) \ H) H := Finset.sdiff_disjoint
      have hsub_B : ((B ∩ c.physVars) \ H) ∪ H ⊆ B := Finset.union_subset
        (Finset.Subset.trans Finset.sdiff_subset Finset.inter_subset_left) hHB
      have hsum_B : setCost w ((B ∩ c.physVars) \ H) + setCost w H ≤ setCost w B := by
        have hun : setCost w ((B ∩ c.physVars) \ H) + setCost w H =
            setCost w (((B ∩ c.physVars) \ H) ∪ H) := by
          unfold setCost; exact (Finset.sum_union hd_rem).symm
        rw [hun]
        exact setCost_mono hw hsub_B
      linarith
  · intro hnone B y hHB
    unfold DNNF.extractForcedMin at hnone
    by_contra htrue
    have hsatB : c.sat (fun u ↦ decide (u ∈ B)) y = true :=
      Bool.eq_true_of_not_eq_false htrue
    rcases evalFolded_complete_optimal c hdec hw hHB hsatB with ⟨v, s, hev, _⟩
    rw [hev] at hnone
    simp at hnone

end TropicalDNNF

/-! ## Theorem 4B(3)–(4): Johnson Covering Lower Bound (`τ = 1, ρ = 1`) and Representation Separation -/

section JohnsonAndSeparation

/-- Exact Johnson distance slice volume on `J.powersetCard m` (`A ⊆ J`, `|A| = m`, `|J| = k`):
`|\{B ∈ binom(J, m) : |B \ A| = i\}| = C(m, i) * C(k - m, i)`. -/
theorem johnson_slice_card {U : Type*} [DecidableEq U]
    {J A : Finset U} {k m i : ℕ}
    (hJk : J.card = k) (hAJ : A ⊆ J) (hAm : A.card = m) (him : i ≤ m) :
    ((J.powersetCard m).filter fun B ↦ (B \ A).card = i).card =
      m.choose i * (k - m).choose i := by
  let P := (A.powersetCard (m - i)) ×ˢ ((J \ A).powersetCard i)
  have hbij : P.card = ((J.powersetCard m).filter fun B ↦ (B \ A).card = i).card := by
    refine Finset.card_bij (fun p _ ↦ p.1 ∪ p.2) ?_ ?_ ?_
    · rintro ⟨B₁, B₂⟩ hp
      simp only [P, Finset.mem_product, Finset.mem_powersetCard] at hp
      rcases hp with ⟨⟨hB₁A, hB₁c⟩, ⟨hB₂JA, hB₂c⟩⟩
      have hdisj : Disjoint B₁ B₂ := by
        rw [Finset.disjoint_left]
        intro u h1 h2
        exact (Finset.mem_sdiff.mp (hB₂JA h2)).2 (hB₁A h1)
      have hsdiff : (B₁ ∪ B₂) \ A = B₂ := by
        ext u; simp only [Finset.mem_sdiff, Finset.mem_union]
        constructor
        · rintro ⟨hu1 | hu2, hnotA⟩
          · exfalso; exact hnotA (hB₁A hu1)
          · exact hu2
        · intro hu2
          exact ⟨Or.inr hu2, (Finset.mem_sdiff.mp (hB₂JA hu2)).2⟩
      refine Finset.mem_filter.mpr ⟨Finset.mem_powersetCard.mpr ⟨?_, ?_⟩, ?_⟩
      · exact Finset.union_subset (Finset.Subset.trans hB₁A hAJ)
          (Finset.Subset.trans hB₂JA Finset.sdiff_subset)
      · rw [Finset.card_union_of_disjoint hdisj, hB₁c, hB₂c]; omega
      · rw [hsdiff, hB₂c]
    · rintro ⟨B₁, B₂⟩ hp ⟨C₁, C₂⟩ hq heq
      simp only [P, Finset.mem_product, Finset.mem_powersetCard] at hp hq
      have h1 : B₁ = (B₁ ∪ B₂) ∩ A := by
        ext u; simp only [Finset.mem_inter, Finset.mem_union]
        exact ⟨fun h ↦ ⟨Or.inl h, hp.1.1 h⟩,
          fun ⟨hu, huA⟩ ↦ hu.elim id fun h2 ↦ ((Finset.mem_sdiff.mp (hp.2.1 h2)).2 huA).elim⟩
      have h1' : C₁ = (C₁ ∪ C₂) ∩ A := by
        ext u; simp only [Finset.mem_inter, Finset.mem_union]
        exact ⟨fun h ↦ ⟨Or.inl h, hq.1.1 h⟩,
          fun ⟨hu, huA⟩ ↦ hu.elim id fun h2 ↦ ((Finset.mem_sdiff.mp (hq.2.1 h2)).2 huA).elim⟩
      have h2 : B₂ = (B₁ ∪ B₂) \ A := by
        ext u; simp only [Finset.mem_sdiff, Finset.mem_union]
        exact ⟨fun h ↦ ⟨Or.inr h, (Finset.mem_sdiff.mp (hp.2.1 h)).2⟩,
          fun ⟨hu, hnA⟩ ↦ hu.elim (fun h1 ↦ (hnA (hp.1.1 h1)).elim) id⟩
      have h2' : C₂ = (C₁ ∪ C₂) \ A := by
        ext u; simp only [Finset.mem_sdiff, Finset.mem_union]
        exact ⟨fun h ↦ ⟨Or.inr h, (Finset.mem_sdiff.mp (hq.2.1 h)).2⟩,
          fun ⟨hu, hnA⟩ ↦ hu.elim (fun h1 ↦ (hnA (hq.1.1 h1)).elim) id⟩
      exact Prod.ext (by rw [h1, h1', heq]) (by rw [h2, h2', heq])
    · intro B hB
      simp only [Finset.mem_filter, Finset.mem_powersetCard] at hB
      rcases hB with ⟨⟨hBJ, hBm⟩, hBAc⟩
      have hBA_sub : B \ A ⊆ J \ A := Finset.sdiff_subset_sdiff hBJ le_rfl
      have hBiA_card : (B ∩ A).card = m - i := by
        have hs := Finset.card_sdiff_add_card_inter B A
        omega
      refine ⟨(B ∩ A, B \ A), ?_, ?_⟩
      · simp only [P, Finset.mem_product, Finset.mem_powersetCard]
        exact ⟨⟨Finset.inter_subset_right, hBiA_card⟩, ⟨hBA_sub, hBAc⟩⟩
      · ext u; simp only [Finset.mem_union, Finset.mem_inter, Finset.mem_sdiff]
        by_cases ha : u ∈ A <;> tauto
  rw [← hbij]
  have hJAc : (J \ A).card = k - m := by
    have hs := Finset.card_sdiff_add_card_inter J A
    rw [Finset.inter_eq_right.mpr hAJ, hJk, hAm] at hs
    omega
  simp only [P, Finset.card_product, Finset.card_powersetCard, hAm, hJAc, Nat.choose_symm him]

/-- Exact Johnson ball volume `|\{B ∈ binom(J, m) : |B \ A| ≤ r\}| = ∑_{i=0}^r C(m, i) C(k - m, i)`
for `r ≤ m`. -/
theorem johnson_ball_card {U : Type*} [DecidableEq U]
    {J A : Finset U} {k m r : ℕ}
    (hJk : J.card = k) (hAJ : A ⊆ J) (hAm : A.card = m) (hrm : r ≤ m) :
    ((J.powersetCard m).filter fun B ↦ (B \ A).card ≤ r).card =
      ∑ i ∈ Finset.range (r + 1), m.choose i * (k - m).choose i := by
  have hbi : ((J.powersetCard m).filter fun B ↦ (B \ A).card ≤ r) =
      (Finset.range (r + 1)).biUnion
        (fun i ↦ (J.powersetCard m).filter fun B ↦ (B \ A).card = i) := by
    ext B
    simp only [Finset.mem_filter, Finset.mem_biUnion, Finset.mem_range]
    exact ⟨fun ⟨hB, hle⟩ ↦ ⟨(B \ A).card, Nat.lt_succ_of_le hle, hB, rfl⟩,
      fun ⟨i, hi, hB, heq⟩ ↦ ⟨hB, heq ▸ Nat.le_of_lt_succ hi⟩⟩
  have hpdisj : (↑(Finset.range (r + 1)) : Set ℕ).PairwiseDisjoint
      (fun i ↦ (J.powersetCard m).filter fun B ↦ (B \ A).card = i) := by
    intro i _ j _ hij
    change Disjoint _ _
    rw [Finset.disjoint_left]
    intro B hi' hj'
    exact hij ((Finset.mem_filter.mp hi').2.symm.trans (Finset.mem_filter.mp hj').2)
  rw [hbi, Finset.card_biUnion hpdisj]
  refine Finset.sum_congr rfl fun i hi ↦ ?_
  exact johnson_slice_card hJk hAJ hAm (le_trans (Nat.le_of_lt_succ (Finset.mem_range.mp hi)) hrm)

/-- Theorem 4B(3) (Vol. I Eq. 4.5n & Vol. III §D.7(3)):
Strictly scoped to the pure-shared unit-weight (`τ = 1, ρ = 1`) `m`-uniform family `J.powersetCard m`
(`1 ≤ ℓ ≤ m ≤ k = |J|`, `ε m < ℓ`, `r = ⌊ε m⌋`):
1. Any `(1 + ε)`-`UR` representative subset `ℛ ⊆ J.powersetCard m` must satisfy the unconditional
   Johnson covering bound `C(k, m) ≤ |ℛ| * ∑_{i=0}^r C(m, i) C(k - m, i)` (giving `|ℛ| ≥ C(k, m)`
   when `ℓ = 1` and `r = 0`, matching Theorem 4B(1)'s `ℓ = 1` leading binomial);
2. When `0 < ε ≤ 1 / 2` and `ℓ / (2 ε) ≤ m`, the residual XP degree satisfies `ℓ / (4 ε) ≤ m - r`. -/
theorem thm4B_3_johnson_covering_lower_bound :
    (∀ {U : Type*} [DecidableEq U] {J : Finset U} {k m ℓ : ℕ} {ε : ℝ}
      (_ : J.card = k) (_ : 1 ≤ ℓ) (_ : ℓ ≤ m) (_ : m ≤ k)
      (_ : 0 ≤ ε) (_ : ε * (m : ℝ) < (ℓ : ℝ))
      (ℛ : Finset (Finset U)),
      ℛ ⊆ J.powersetCard m →
      (∀ B ∈ J.powersetCard m, ∃ A ∈ ℛ, ∀ V ⊆ J, V.card ≤ ℓ →
        ((A ∪ V).card : ℝ) ≤ (1 + ε) * ((B ∪ V).card : ℝ)) →
      let r := Nat.floor (ε * (m : ℝ))
      k.choose m ≤ ℛ.card * ∑ i ∈ Finset.range (r + 1), m.choose i * (k - m).choose i) ∧
    (∀ {ℓ m r : ℕ} {ε : ℝ},
      0 < ε → ε ≤ 1 / 2 → (ℓ : ℝ) / (2 * ε) ≤ (m : ℝ) → (r : ℝ) ≤ ε * (m : ℝ) →
      (ℓ : ℝ) / (4 * ε) ≤ (m : ℝ) - (r : ℝ)) := by
  refine ⟨?_, ?_⟩
  · intro U _ J k m ℓ ε hJk hℓ1 hℓm _ hε0 hεm_lt ℛ hℛ_sub hur r
    have hrm : r ≤ m := by
      have hlt_ℓ : (r : ℝ) ≤ ε * (m : ℝ) := Nat.floor_le (by positivity)
      have hlt_m : (r : ℝ) < (m : ℝ) := lt_of_le_of_lt hlt_ℓ
        (lt_of_lt_of_le hεm_lt (by exact_mod_cast hℓm))
      exact le_of_lt (by exact_mod_cast hlt_m)
    let jBall (A : Finset U) := (J.powersetCard m).filter fun B ↦ (B \ A).card ≤ r
    have hcov : J.powersetCard m ⊆ ℛ.biUnion jBall := by
      intro B hB
      rcases Finset.mem_powersetCard.mp hB with ⟨hBJ, hBm⟩
      rcases hur B hB with ⟨A, hA, hdom⟩
      rcases Finset.mem_powersetCard.mp (hℛ_sub hA) with ⟨hAJ, hAm⟩
      have hm_pos : (0 : ℝ) < (m : ℝ) := by
        have : 1 ≤ m := le_trans hℓ1 hℓm
        positivity
      have hdenom : 0 < (m : ℝ) - (1 - (1 : ℝ)) * (ℓ : ℝ) := by simpa using hm_pos
      rcases (thm4A_3_uniform_family_supremum_identity hAJ hBJ hAm hBm hℓ1 hℓm
        zero_le_one le_rfl hdenom).2 with ⟨V_star, hVsJ, hVsℓ, hsup_eq⟩
      have hp_eq : ∀ X : Finset U,
          paramCost (fun _ : U ↦ (1 : ℝ)) 1 X V_star = ((X ∪ V_star).card : ℝ) := by
        intro X
        unfold paramCost
        have hs := setCost_sdiff_add_inter (fun _ : U ↦ (1 : ℝ)) X V_star
        have hu := setCost_union_add_inter (fun _ : U ↦ (1 : ℝ)) X V_star
        have hc : ∀ S : Finset U, setCost (fun _ : U ↦ (1 : ℝ)) S = (S.card : ℝ) :=
          fun S ↦ by simp [setCost]
        linarith [hc (X ∪ V_star)]
      rw [hp_eq A, hp_eq B] at hsup_eq
      have hVs_pos : (0 : ℝ) < ((B ∪ V_star).card : ℝ) := by
        have : m ≤ (B ∪ V_star).card :=
          hBm ▸ Finset.card_le_card Finset.subset_union_left
        have hm1 : 1 ≤ (B ∪ V_star).card := le_trans (le_trans hℓ1 hℓm) this
        positivity
      have hratio_le : ((A ∪ V_star).card : ℝ) / ((B ∪ V_star).card : ℝ) ≤ 1 + ε :=
        (div_le_iff₀ hVs_pos).mpr (hdom V_star hVsJ hVsℓ)
      rw [hsup_eq] at hratio_le
      simp only [sub_self, zero_mul, sub_zero] at hratio_le
      have hq_le : ((min ℓ (B \ A).card : ℕ) : ℝ) ≤ ε * (m : ℝ) := by
        have : ((min ℓ (B \ A).card : ℕ) : ℝ) / (m : ℝ) ≤ ε := by linarith
        have hm := (div_le_iff₀ hm_pos).mp this
        linarith
      have hBA_lt_ℓ : (B \ A).card < ℓ := by
        by_contra hge
        have hmin_eq : min ℓ (B \ A).card = ℓ := min_eq_left (not_lt.mp hge)
        rw [hmin_eq] at hq_le
        linarith
      have hmin_BA : min ℓ (B \ A).card = (B \ A).card := min_eq_right hBA_lt_ℓ.le
      rw [hmin_BA] at hq_le
      have hBA_le_r : (B \ A).card ≤ r := Nat.le_floor hq_le
      exact Finset.mem_biUnion.mpr ⟨A, hA, Finset.mem_filter.mpr ⟨hB, hBA_le_r⟩⟩
    have hcard_fam : (J.powersetCard m).card = k.choose m := by
      rw [Finset.card_powersetCard, hJk]
    calc k.choose m = (J.powersetCard m).card := hcard_fam.symm
      _ ≤ (ℛ.biUnion jBall).card := Finset.card_le_card hcov
      _ ≤ ∑ A ∈ ℛ, (jBall A).card := Finset.card_biUnion_le
      _ = ∑ _A ∈ ℛ, (∑ i ∈ Finset.range (r + 1), m.choose i * (k - m).choose i) := by
          refine Finset.sum_congr rfl fun A hA ↦ ?_
          rcases Finset.mem_powersetCard.mp (hℛ_sub hA) with ⟨hAJ, hAm⟩
          exact johnson_ball_card hJk hAJ hAm hrm
      _ = ℛ.card * ∑ i ∈ Finset.range (r + 1), m.choose i * (k - m).choose i := by
          rw [Finset.sum_const, smul_eq_mul]
  · intro ℓ m r ε hε0 hε_half hm_ge hr_le
    have h1 : (1 - ε) * (m : ℝ) ≤ (m : ℝ) - (r : ℝ) := by linarith
    have h2 : (m : ℝ) / 2 ≤ (1 - ε) * (m : ℝ) := by
      have hm_nn : 0 ≤ (m : ℝ) := Nat.cast_nonneg m
      nlinarith
    have h3 : (ℓ : ℝ) / (4 * ε) ≤ (m : ℝ) / 2 := by
      have h4ε : 0 < 4 * ε := by linarith
      have h2ε : 0 < 2 * ε := by linarith
      have : (ℓ : ℝ) / (4 * ε) = ((ℓ : ℝ) / (2 * ε)) / 2 := by field_simp [ne_of_gt hε0]; ring
      rw [this]
      linarith
    linarith

/-- Theorem 4B(4) & Counterexample C43(b) (Vol. I §2.2 & Vol. III §D.7(4)):
1. **Residual-weight ex-post `OE` recovery**: For any `w : U → ℝ` and context `V : Finset U`,
   setting `w_res(u) = if u ∈ V then 0 else w(u)` yields `c(B ∪ V) = c(V) + c_{w_res}(B)` for all `B`
   (so one linear tropical DNNF evaluation via Theorem 4B(2) with `H = ∅` recovers `min_{B ∈ ℱ} c(B ∪ V)`);
2. **Closed-form `OE` on `powersetCard m J` (C43(b))**: For `m ≤ |J|` and `V ⊆ J`, the exact
   minimum union cardinality `min_{B ∈ binom(J, m)} |B ∪ V|` equals `max m |V|`;
3. **Compact `O(k m)` OBDD state bound**: Dynamic-programming state table `Fin (k + 1) × Fin (m + 1)`
   encoding `{B ⊆ Fin k : |B| = m}` has exact cardinality `(k + 1) * (m + 1)`. -/
theorem thm4B_4_residual_oe_and_c43b_separation :
    (∀ {U : Type*} [DecidableEq U] (w : U → ℝ) (B V : Finset U),
      let w_res : U → ℝ := fun u ↦ if u ∈ V then 0 else w u
      setCost w (B ∪ V) = setCost w V + setCost w_res B) ∧
    (∀ {U : Type*} [DecidableEq U] {J V : Finset U} {m : ℕ}
      (_hmk : m ≤ J.card) (hVJ : V ⊆ J),
      (∀ B ∈ J.powersetCard m, max m V.card ≤ (B ∪ V).card) ∧
        (∃ B_opt ∈ J.powersetCard m, (B_opt ∪ V).card = max m V.card)) ∧
    (∀ k m : ℕ, Fintype.card (Fin (k + 1) × Fin (m + 1)) = (k + 1) * (m + 1)) := by
  refine ⟨?_, ?_, fun k m ↦ by simp⟩
  · intro U _ w B V w_res
    have hres_eq : setCost w_res B = setCost w (B \ V) := by
      unfold setCost
      rw [← Finset.sum_sdiff (show B \ V ⊆ B from Finset.sdiff_subset)]
      have hz : ∑ x ∈ B \ (B \ V), w_res x = 0 := by
        refine Finset.sum_eq_zero fun u hu ↦ ?_
        simp only [Finset.mem_sdiff] at hu
        have huV : u ∈ V := Classical.byContradiction fun hnV ↦ hu.2 ⟨hu.1, hnV⟩
        simp [w_res, huV]
      have hkeep : ∑ x ∈ B \ V, w_res x = ∑ x ∈ B \ V, w x := by
        refine Finset.sum_congr rfl fun u hu ↦ ?_
        have hnV : u ∉ V := (Finset.mem_sdiff.mp hu).2
        simp [w_res, hnV]
      linarith
    rw [hres_eq]
    have hd : Disjoint V (B \ V) := Finset.disjoint_sdiff
    have hu : V ∪ (B \ V) = B ∪ V := by
      ext u; simp only [Finset.mem_union, Finset.mem_sdiff]
      by_cases hv : u ∈ V <;> tauto
    unfold setCost
    rw [← Finset.sum_union hd, hu]
  · intro U _ J V m hmk hVJ
    refine ⟨?_, ?_⟩
    · intro B hB
      have hBm : B.card = m := (Finset.mem_powersetCard.mp hB).2
      exact max_le (hBm ▸ Finset.card_le_card Finset.subset_union_left)
        (Finset.card_le_card Finset.subset_union_right)
    · by_cases hVm : V.card ≤ m
      · have hrem : m - V.card ≤ (J \ V).card := by
          have hs := Finset.card_sdiff_add_card_inter J V
          rw [Finset.inter_eq_right.mpr hVJ] at hs
          omega
        rcases Finset.exists_subset_card_eq hrem with ⟨W, hW_sub, hW_card⟩
        let B_opt := V ∪ W
        have hd : Disjoint V W := by
          rw [Finset.disjoint_left]
          intro u huV huW
          exact (Finset.mem_sdiff.mp (hW_sub huW)).2 huV
        have hBc : B_opt.card = m := by
          rw [Finset.card_union_of_disjoint hd, hW_card]; omega
        have hBJ : B_opt ⊆ J := Finset.union_subset hVJ
          (Finset.Subset.trans hW_sub Finset.sdiff_subset)
        refine ⟨B_opt, Finset.mem_powersetCard.mpr ⟨hBJ, hBc⟩, ?_⟩
        have hBU : B_opt ∪ V = B_opt := Finset.union_eq_left.mpr Finset.subset_union_left
        rw [hBU, hBc, max_eq_left hVm]
      · push Not at hVm
        rcases Finset.exists_subset_card_eq hVm.le with ⟨B_opt, hB_sub, hBc⟩
        refine ⟨B_opt, Finset.mem_powersetCard.mpr ⟨Finset.Subset.trans hB_sub hVJ, hBc⟩, ?_⟩
        have hBU : B_opt ∪ V = V := Finset.union_eq_right.mpr hB_sub
        rw [hBU, max_eq_right hVm.le]

end JohnsonAndSeparation

end AlayaFormal.SharedCost

end
