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

/-! ### Shared-Gate Topologically Ordered Decomposable DNNF DAG & Width-Bounded Tree Decomposition -/

/-- Gate operation at topological index `g : Fin M` of a shared-gate `DNNFDAG`:
child wires carry strict topological proofs `c.val < g.val`, enabling arbitrary fan-out gate sharing
without cycles or exponential tree unfolding (Vol. I Theorem 4B(2), Eq. 4.5m). -/
inductive DAGGate (M : ℕ) (PhysVar AuxVar : Type*) (g : Fin M) : Type _
  | const (b : Bool) : DAGGate M PhysVar AuxVar g
  | physLit (u : PhysVar) (pos : Bool) : DAGGate M PhysVar AuxVar g
  | auxLit (a : AuxVar) (pos : Bool) : DAGGate M PhysVar AuxVar g
  | orGate (c₁ c₂ : {c : Fin M // c.val < g.val}) : DAGGate M PhysVar AuxVar g
  | andGate (c₁ c₂ : {c : Fin M // c.val < g.val}) : DAGGate M PhysVar AuxVar g

/-- Physical variable scope of gate `g : Fin M` in a topologically ordered gate array. -/
def dagPhysScope {M : ℕ} {PhysVar AuxVar : Type*} [DecidableEq PhysVar]
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g) (g : Fin M) : Finset PhysVar :=
  match gates g with
  | .const _ => ∅
  | .physLit u _ => {u}
  | .auxLit _ _ => ∅
  | .orGate c₁ c₂ => dagPhysScope gates c₁.1 ∪ dagPhysScope gates c₂.1
  | .andGate c₁ c₂ => dagPhysScope gates c₁.1 ∪ dagPhysScope gates c₂.1
termination_by g.val
decreasing_by
  all_goals
    first
    | exact c₁.2
    | exact c₂.2

/-- Auxiliary existential variable scope of gate `g : Fin M` in a topologically ordered gate array. -/
def dagAuxScope {M : ℕ} {PhysVar AuxVar : Type*} [DecidableEq AuxVar]
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g) (g : Fin M) : Finset AuxVar :=
  match gates g with
  | .const _ => ∅
  | .physLit _ _ => ∅
  | .auxLit a _ => {a}
  | .orGate c₁ c₂ => dagAuxScope gates c₁.1 ∪ dagAuxScope gates c₂.1
  | .andGate c₁ c₂ => dagAuxScope gates c₁.1 ∪ dagAuxScope gates c₂.1
termination_by g.val
decreasing_by
  all_goals
    first
    | exact c₁.2
    | exact c₂.2

/-- Boolean satisfaction of gate `g : Fin M` under physical assignment `x` and auxiliary `y`. -/
def dagSat {M : ℕ} {PhysVar AuxVar : Type*}
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g)
    (x : PhysVar → Bool) (y : AuxVar → Bool) (g : Fin M) : Bool :=
  match gates g with
  | .const b => b
  | .physLit u pos => x u == pos
  | .auxLit a pos => y a == pos
  | .orGate c₁ c₂ => dagSat gates x y c₁.1 || dagSat gates x y c₂.1
  | .andGate c₁ c₂ => dagSat gates x y c₁.1 && dagSat gates x y c₂.1
termination_by g.val
decreasing_by
  all_goals
    first
    | exact c₁.2
    | exact c₂.2

/-- Shared-gate topologically ordered decomposable DNNF DAG of `M` indexed gates:
`.orGate` nodes allow unrestricted sub-DAG sharing, nondeterminism, and non-smoothness, while
`.andGate c₁ c₂` enforces disjoint physical and auxiliary variable scopes. -/
structure DNNFDAG (M : ℕ) (PhysVar AuxVar : Type*)
    [DecidableEq PhysVar] [DecidableEq AuxVar] where
  gates : (g : Fin M) → DAGGate M PhysVar AuxVar g
  decomposable : ∀ (g : Fin M) (c₁ c₂ : {c : Fin M // c.val < g.val}),
    gates g = .andGate c₁ c₂ →
      Disjoint (dagPhysScope gates c₁.1) (dagPhysScope gates c₂.1) ∧
        Disjoint (dagAuxScope gates c₁.1) (dagAuxScope gates c₂.1)

/-- Satisfaction of `root : Fin M` in `D : DNNFDAG M PhysVar AuxVar`. -/
def DNNFDAG.sat {M : ℕ} {PhysVar AuxVar : Type*}
    [DecidableEq PhysVar] [DecidableEq AuxVar]
    (D : DNNFDAG M PhysVar AuxVar) (root : Fin M)
    (x : PhysVar → Bool) (y : AuxVar → Bool) : Bool :=
  dagSat D.gates x y root

theorem dagSat_congr {M : ℕ} {PhysVar AuxVar : Type*}
    [DecidableEq PhysVar] [DecidableEq AuxVar]
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g) :
    ∀ (n : ℕ) (hn : n < M) {x₁ x₂ : PhysVar → Bool} {y₁ y₂ : AuxVar → Bool},
      (∀ u ∈ dagPhysScope gates ⟨n, hn⟩, x₁ u = x₂ u) →
      (∀ a ∈ dagAuxScope gates ⟨n, hn⟩, y₁ a = y₂ a) →
      dagSat gates x₁ y₁ ⟨n, hn⟩ = dagSat gates x₂ y₂ ⟨n, hn⟩ := by
  intro n
  induction n using Nat.strong_induction_on with
  | ind n ih =>
    intro hn x₁ x₂ y₁ y₂ hx hy
    let g : Fin M := ⟨n, hn⟩
    rw [dagSat]
    symm
    rw [dagSat]
    symm
    cases hgate : gates g with
    | const b => rfl
    | physLit u pos =>
      have hu : u ∈ dagPhysScope gates g := by
        rw [dagPhysScope, hgate]; exact Finset.mem_singleton_self u
      simp [hx u hu]
    | auxLit a pos =>
      have ha : a ∈ dagAuxScope gates g := by
        rw [dagAuxScope, hgate]; exact Finset.mem_singleton_self a
      simp [hy a ha]
    | orGate c₁ c₂ =>
      have hscP : dagPhysScope gates g =
          dagPhysScope gates c₁.1 ∪ dagPhysScope gates c₂.1 := by
        rw [dagPhysScope, hgate]
      have hscA : dagAuxScope gates g =
          dagAuxScope gates c₁.1 ∪ dagAuxScope gates c₂.1 := by
        rw [dagAuxScope, hgate]
      have heq₁ := ih c₁.1.val c₁.2 c₁.1.2
        (fun u hu ↦ hx u (by rw [hscP]; exact Finset.mem_union_left _ hu))
        (fun a ha ↦ hy a (by rw [hscA]; exact Finset.mem_union_left _ ha))
      have heq₂ := ih c₂.1.val c₂.2 c₂.1.2
        (fun u hu ↦ hx u (by rw [hscP]; exact Finset.mem_union_right _ hu))
        (fun a ha ↦ hy a (by rw [hscA]; exact Finset.mem_union_right _ ha))
      simp only [Fin.eta] at heq₁ heq₂
      simp [heq₁, heq₂]
    | andGate c₁ c₂ =>
      have hscP : dagPhysScope gates g =
          dagPhysScope gates c₁.1 ∪ dagPhysScope gates c₂.1 := by
        rw [dagPhysScope, hgate]
      have hscA : dagAuxScope gates g =
          dagAuxScope gates c₁.1 ∪ dagAuxScope gates c₂.1 := by
        rw [dagAuxScope, hgate]
      have heq₁ := ih c₁.1.val c₁.2 c₁.1.2
        (fun u hu ↦ hx u (by rw [hscP]; exact Finset.mem_union_left _ hu))
        (fun a ha ↦ hy a (by rw [hscA]; exact Finset.mem_union_left _ ha))
      have heq₂ := ih c₂.1.val c₂.2 c₂.1.2
        (fun u hu ↦ hx u (by rw [hscP]; exact Finset.mem_union_right _ hu))
        (fun a ha ↦ hy a (by rw [hscA]; exact Finset.mem_union_right _ ha))
      simp only [Fin.eta] at heq₁ heq₂
      simp [heq₁, heq₂]

/-- Memoized DP cell for a single gate in `DNNFDAG`: stores tropical `(min, +)` residual value
(`none = +∞`) and winning `.orGate` branch flag (`false` = left wire, `true` = right wire). -/
structure DAGDPCell where
  val : Option ℝ
  pickRight : Bool

/-- Single-gate `O(1)` tropical `(min, +)` evaluation reading ONLY already-computed prefix DP cells
(`lookup c` for `c.1.val < g.val`, zero recursive gate re-evaluation!). -/
noncomputable def evalSingleDAGGate {M : ℕ} {PhysVar AuxVar : Type*} [DecidableEq PhysVar]
    (w : PhysVar → ℝ) (H : Finset PhysVar) {g : Fin M}
    (op : DAGGate M PhysVar AuxVar g)
    (lookup : {c : Fin M // c.val < g.val} → DAGDPCell) : DAGDPCell :=
  match op with
  | .const b => if b then ⟨some 0, false⟩ else ⟨none, false⟩
  | .physLit u pos =>
      if u ∈ H then
        if pos then ⟨some 0, false⟩ else ⟨none, false⟩
      else
        if pos then ⟨some (w u), false⟩ else ⟨some 0, false⟩
  | .auxLit _ _ => ⟨some 0, false⟩
  | .orGate c₁ c₂ =>
      match (lookup c₁).val, (lookup c₂).val with
      | none, none => ⟨none, false⟩
      | some v₁, none => ⟨some v₁, false⟩
      | none, some v₂ => ⟨some v₂, true⟩
      | some v₁, some v₂ =>
          if v₁ ≤ v₂ then ⟨some v₁, false⟩ else ⟨some v₂, true⟩
  | .andGate c₁ c₂ =>
      match (lookup c₁).val, (lookup c₂).val with
      | some v₁, some v₂ => ⟨some (v₁ + v₂), false⟩
      | _, _ => ⟨none, false⟩

/-- Appends one newly computed `DAGDPCell` at index `k` of a prefix DP table `Fin k → α`. -/
def extendDPTable {α : Type*} {k : ℕ} (tbl : Fin k → α) (cell : α) (idx : Fin (k + 1)) : α :=
  if h : idx.val < k then tbl ⟨idx.val, h⟩ else cell

/-- Single-pass bottom-up DP prefix builder over `0 .. k - 1` (`k ≤ M`), returning the memoized
prefix DP table `Fin k → DAGDPCell` together with the exact number of gate evaluations performed. -/
noncomputable def buildDPPrefix {M : ℕ} {PhysVar AuxVar : Type*} [DecidableEq PhysVar]
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g)
    (w : PhysVar → ℝ) (H : Finset PhysVar) :
    (k : ℕ) → k ≤ M → (Fin k → DAGDPCell) × ℕ
  | 0, _ => (Fin.elim0, 0)
  | k + 1, hk =>
      let prev := buildDPPrefix gates w H k (Nat.le_of_succ_le hk)
      let g : Fin M := ⟨k, hk⟩
      let cell := evalSingleDAGGate w H (gates g) (fun c ↦ prev.1 ⟨c.1.val, c.2⟩)
      (extendDPTable prev.1 cell, prev.2 + 1)

theorem buildDPPrefix_steps {M : ℕ} {PhysVar AuxVar : Type*} [DecidableEq PhysVar]
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g)
    (w : PhysVar → ℝ) (H : Finset PhysVar) :
    ∀ (k : ℕ) (hk : k ≤ M), (buildDPPrefix gates w H k hk).2 = k
  | 0, _ => rfl
  | k + 1, hk => by
      simp only [buildDPPrefix]
      rw [buildDPPrefix_steps gates w H k (Nat.le_of_succ_le hk)]

theorem buildDPPrefix_eq_evalSingle {M : ℕ} {PhysVar AuxVar : Type*} [DecidableEq PhysVar]
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g)
    (w : PhysVar → ℝ) (H : Finset PhysVar) :
    ∀ (k : ℕ) (hk : k ≤ M) (i : Fin k),
      let tbl := (buildDPPrefix gates w H k hk).1
      tbl i = evalSingleDAGGate w H (gates ⟨i.val, lt_of_lt_of_le i.2 hk⟩)
        (fun c ↦ tbl ⟨c.1.val, lt_trans c.2 i.2⟩)
  | 0, _, i => Fin.elim0 i
  | k + 1, hk, i => by
      intro tbl
      let prev := buildDPPrefix gates w H k (Nat.le_of_succ_le hk)
      let cell := evalSingleDAGGate w H (gates ⟨k, hk⟩) (fun c ↦ prev.1 ⟨c.1.val, c.2⟩)
      have htbl : tbl = extendDPTable prev.1 cell := rfl
      by_cases hi : i.val < k
      · have h_lhs : tbl i = prev.1 ⟨i.val, hi⟩ := by
          rw [htbl]; simp [extendDPTable, hi]
        have h_ih := buildDPPrefix_eq_evalSingle gates w H k (Nat.le_of_succ_le hk) ⟨i.val, hi⟩
        dsimp only at h_ih
        rw [h_lhs, h_ih]
        congr 1
        funext c
        have hc_lt : c.1.val < k := lt_trans c.2 hi
        rw [htbl]
        simp [extendDPTable, hc_lt, prev]
      · have hik : i.val = k := by omega
        have h_lhs : tbl i = cell := by
          rw [htbl]; simp [extendDPTable, hi]
        rw [h_lhs]
        dsimp only [cell]
        have hi_eq : i = ⟨k, Nat.lt_succ_self k⟩ := Fin.ext hik
        subst i
        congr 1
        funext c
        have hc_lt : c.1.val < k := c.2
        rw [htbl]
        simp [extendDPTable, hc_lt]

/-- Array-backed bottom-up evaluation.  Each extension computes one gate and appends its
cell; child wires read existing array entries.  The function table above remains the
logical specification, so its lookup-chain representation is not a constant-time claim. -/
noncomputable def buildDPArray {M : ℕ} {PhysVar AuxVar : Type*} [DecidableEq PhysVar]
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g)
    (w : PhysVar → ℝ) (H : Finset PhysVar) :
    (k : ℕ) → k ≤ M → {a : Array DAGDPCell // a.size = k}
  | 0, _ => ⟨#[], rfl⟩
  | k + 1, hk =>
      let prev := buildDPArray gates w H k (Nat.le_of_succ_le hk)
      let cell := evalSingleDAGGate w H (gates ⟨k, hk⟩)
        (fun c ↦ prev.1[c.1.val]'(by rw [prev.2]; exact c.2))
      ⟨prev.1.push cell, by simp [prev.2]⟩

/-- Every stored array cell equals the already-proved tropical DP specification. -/
theorem buildDPArray_eq_prefix {M : ℕ} {PhysVar AuxVar : Type*} [DecidableEq PhysVar]
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g)
    (w : PhysVar → ℝ) (H : Finset PhysVar) :
    ∀ (k : ℕ) (hk : k ≤ M) (i : Fin k),
      (buildDPArray gates w H k hk).1[i.val]'(by
        rw [(buildDPArray gates w H k hk).2]; exact i.2) =
      (buildDPPrefix gates w H k hk).1 i
  | 0, _, i => Fin.elim0 i
  | k + 1, hk, i => by
      let prev := buildDPArray gates w H k (Nat.le_of_succ_le hk)
      have hlookup :
          (fun c : {c : Fin M // c.val < k} ↦
            prev.1[c.1.val]'(by rw [prev.2]; exact c.2)) =
          (fun c ↦ (buildDPPrefix gates w H k (Nat.le_of_succ_le hk)).1 ⟨c.1.val, c.2⟩) := by
        funext c
        exact buildDPArray_eq_prefix gates w H k (Nat.le_of_succ_le hk) ⟨c.1.val, c.2⟩
      by_cases hi : i.val < k
      · simpa only [buildDPArray, Array.getElem_push,
          (buildDPArray gates w H k (Nat.le_of_succ_le hk)).2, hi, ↓reduceDIte,
          buildDPPrefix, extendDPTable] using
          buildDPArray_eq_prefix gates w H k (Nat.le_of_succ_le hk) ⟨i.val, hi⟩
      · simp only [buildDPArray, Array.getElem_push,
          (buildDPArray gates w H k (Nat.le_of_succ_le hk)).2, hi, ↓reduceDIte,
          buildDPPrefix, extendDPTable]
        exact congrArg (evalSingleDAGGate w H (gates ⟨k, hk⟩)) hlookup

/-- The number of binary child wires counts both occurrences of a shared child. -/
def DAGGate.wireCount {M : ℕ} {PhysVar AuxVar : Type*} {g : Fin M} :
    DAGGate M PhysVar AuxVar g → ℕ
  | .orGate _ _ => 2
  | .andGate _ _ => 2
  | _ => 0

/-- The array pass evaluates `M` gates and reads at most `2M` child wires, using the
standard array random-access / amortized-push arithmetic-operation model. -/
theorem dag_gate_and_wire_operation_bound {M : ℕ} {PhysVar AuxVar : Type*}
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g) :
    M + (∑ g : Fin M, (gates g).wireCount) ≤ 3 * M := by
  have hwire : (∑ g : Fin M, (gates g).wireCount) ≤ 2 * M := by
    calc (∑ g : Fin M, (gates g).wireCount) ≤ ∑ _g : Fin M, 2 := by
            apply Finset.sum_le_sum
            intro g _
            cases gates g <;> simp [DAGGate.wireCount]
      _ = 2 * M := by simp [Nat.mul_comm]
  omega

/-- A shared doubling diamond: gate zero is a positive physical literal; each subsequent
OR has two wires to the preceding gate.  The wires remain distinct in tree unfolding. -/
def sharedDiamondGates (n : ℕ) (g : Fin (n + 1)) : DAGGate (n + 1) Unit Empty g :=
  match hg : g.val with
  | 0 => .physLit () true
  | i + 1 =>
      let c : {c : Fin (n + 1) // c.val < g.val} :=
        ⟨⟨i, by omega⟩, by change i < g.val; omega⟩
      .orGate c c

/-- This is an actual topologically ordered shared-gate DAG, rather than a tree datatype. -/
def sharedDiamondDAG (n : ℕ) : DNNFDAG (n + 1) Unit Empty where
  gates := sharedDiamondGates n
  decomposable := by
    intro g c₁ c₂ hgate
    rcases g with ⟨i, hi⟩
    cases i with
    | zero => simp [sharedDiamondGates] at hgate
    | succ i => simp [sharedDiamondGates] at hgate

/-- Number of leaves of the full tree unfolding, counting shared child wires separately. -/
def dagUnfoldedLeaves {M : ℕ} {PhysVar AuxVar : Type*}
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g) (g : Fin M) : ℕ :=
  match gates g with
  | .orGate c₁ c₂ => dagUnfoldedLeaves gates c₁.1 + dagUnfoldedLeaves gates c₂.1
  | .andGate c₁ c₂ => dagUnfoldedLeaves gates c₁.1 + dagUnfoldedLeaves gates c₂.1
  | _ => 1
termination_by g.val
decreasing_by all_goals first | exact c₁.2 | exact c₂.2

theorem sharedDiamond_unfolded_leaves (n : ℕ) (g : Fin (n + 1)) :
    dagUnfoldedLeaves (sharedDiamondGates n) g = 2 ^ g.val := by
  have haux : ∀ i (hi : i < n + 1),
      dagUnfoldedLeaves (sharedDiamondGates n) ⟨i, hi⟩ = 2 ^ i := by
    intro i
    induction i using Nat.strong_induction_on with
    | ind i ih =>
      intro hi
      cases i with
      | zero => rw [dagUnfoldedLeaves]; simp [sharedDiamondGates]
      | succ j =>
        have hj : j < n + 1 := by omega
        have hrec := ih j (Nat.lt_succ_self j) hj
        rw [dagUnfoldedLeaves]
        simp only [sharedDiamondGates]
        simp only [hrec, pow_succ, Nat.mul_two]
  exact haux g.val g.2

/-- Exponential tree size versus linear DAG gate operations, for every depth `n`. -/
theorem sharedDiamond_exponential_unfolding_linear_dp (n : ℕ) :
    dagUnfoldedLeaves (sharedDiamondDAG n).gates ⟨n, Nat.lt_succ_self n⟩ = 2 ^ n ∧
      (buildDPPrefix (sharedDiamondDAG n).gates (fun _ ↦ (1 : ℝ)) ∅ (n + 1) le_rfl).2 = n + 1 ∧
      (buildDPArray (sharedDiamondDAG n).gates (fun _ ↦ (1 : ℝ)) ∅ (n + 1) le_rfl).1.size = n + 1 ∧
      (n + 1) + (∑ g : Fin (n + 1), ((sharedDiamondDAG n).gates g).wireCount) ≤ 3 * (n + 1) := by
  exact ⟨sharedDiamond_unfolded_leaves n ⟨n, Nat.lt_succ_self n⟩,
    buildDPPrefix_steps _ _ _ _ _, (buildDPArray _ _ _ _ _).2,
    dag_gate_and_wire_operation_bound _⟩

/-- Winning-pointer witness specification of gate `g : Fin M` induced by a DP table `dpTable`. -/
def dagGateWitness {M : ℕ} {PhysVar AuxVar : Type*} [DecidableEq PhysVar]
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g)
    (dpTable : Fin M → DAGDPCell) (H : Finset PhysVar) (g : Fin M) : Finset PhysVar :=
  match gates g with
  | .const _ => ∅
  | .physLit u pos => if u ∈ H then ∅ else if pos then {u} else ∅
  | .auxLit _ _ => ∅
  | .orGate c₁ c₂ =>
      if (dpTable g).pickRight then
        dagGateWitness gates dpTable H c₂.1
      else
        dagGateWitness gates dpTable H c₁.1
  | .andGate c₁ c₂ =>
      dagGateWitness gates dpTable H c₁.1 ∪ dagGateWitness gates dpTable H c₂.1
termination_by g.val
decreasing_by
  all_goals
    first
    | exact c₁.2
    | exact c₂.2

/-- Single-pass top-down reverse-topological winning-pointer witness reconstruction (`k - 1 .. 0`):
propagates an `active : Finset (Fin M)` mark set along winning `.orGate` pointers and `.andGate`
children, visiting each gate index **at most once** (`k` loop steps, zero tree unfolding!). -/
def reconstructSweepPrefix {M : ℕ} {PhysVar AuxVar : Type*} [DecidableEq PhysVar]
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g)
    (dpTable : Fin M → DAGDPCell) (H : Finset PhysVar) :
    (k : ℕ) → k ≤ M → Finset (Fin M) → Finset PhysVar → ℕ → Finset PhysVar × ℕ
  | 0, _, _, acc, steps => (acc, steps)
  | k + 1, hk, active, acc, steps =>
      let g : Fin M := ⟨k, hk⟩
      if g ∈ active then
        let rest := active.erase g
        match gates g with
        | .const _ =>
            reconstructSweepPrefix gates dpTable H k (Nat.le_of_succ_le hk) rest acc (steps + 1)
        | .physLit u pos =>
            let addSet : Finset PhysVar := if u ∈ H then ∅ else if pos then {u} else ∅
            reconstructSweepPrefix gates dpTable H k (Nat.le_of_succ_le hk)
              rest (acc ∪ addSet) (steps + 1)
        | .auxLit _ _ =>
            reconstructSweepPrefix gates dpTable H k (Nat.le_of_succ_le hk) rest acc (steps + 1)
        | .orGate c₁ c₂ =>
            let cWin : Fin M := if (dpTable g).pickRight then c₂.1 else c₁.1
            reconstructSweepPrefix gates dpTable H k (Nat.le_of_succ_le hk)
              (insert cWin rest) acc (steps + 1)
        | .andGate c₁ c₂ =>
            reconstructSweepPrefix gates dpTable H k (Nat.le_of_succ_le hk)
              (insert c₁.1 (insert c₂.1 rest)) acc (steps + 1)
      else
        reconstructSweepPrefix gates dpTable H k (Nat.le_of_succ_le hk) active acc (steps + 1)

theorem reconstructSweepPrefix_spec {M : ℕ} {PhysVar AuxVar : Type*} [DecidableEq PhysVar]
    (gates : (g : Fin M) → DAGGate M PhysVar AuxVar g)
    (dpTable : Fin M → DAGDPCell) (H : Finset PhysVar) :
    ∀ (k : ℕ) (hk : k ≤ M) (active : Finset (Fin M)),
      (∀ x ∈ active, x.val < k) →
      ∀ (acc : Finset PhysVar) (steps : ℕ),
        reconstructSweepPrefix gates dpTable H k hk active acc steps =
          (acc ∪ active.biUnion (dagGateWitness gates dpTable H), steps + k) := by
  intro k
  induction k with
  | zero =>
    intro hk active hact acc steps
    have hempty : active = ∅ := by
      ext x; simp only [Finset.notMem_empty, iff_false]; intro hx; exact Nat.not_lt_zero _ (hact x hx)
    subst hempty
    simp [reconstructSweepPrefix]
  | succ k ih =>
    intro hk active hact acc steps
    let g : Fin M := ⟨k, hk⟩
    let W := dagGateWitness gates dpTable H
    by_cases hg : g ∈ active
    · let rest := active.erase g
      have hrest_lt : ∀ x ∈ rest, x.val < k := by
        intro x hx
        rcases Finset.mem_erase.mp hx with ⟨hne, hmem⟩
        have hlt := hact x hmem
        have hval_ne : x.val ≠ k := fun hv ↦ hne (Fin.ext hv)
        omega
      have hact_split : active.biUnion W = W g ∪ rest.biUnion W := by
        have hins : insert g rest = active := Finset.insert_erase hg
        rw [← hins, Finset.biUnion_insert]
      change (⟨k, hk⟩ : Fin M) ∈ active at hg
      simp only [reconstructSweepPrefix, hg, ↓reduceIte]
      cases hgate : gates g with
      | const b =>
        dsimp only
        have hWg : W g = ∅ := by dsimp [W]; rw [dagGateWitness, hgate]
        rw [ih (Nat.le_of_succ_le hk) rest hrest_lt acc (steps + 1), hact_split, hWg,
          Finset.empty_union]
        exact Prod.ext rfl (by omega)
      | physLit u pos =>
        dsimp only
        have hWg : W g = (if u ∈ H then ∅ else if pos then {u} else ∅) := by
          dsimp [W]; rw [dagGateWitness, hgate]
        rw [ih (Nat.le_of_succ_le hk) rest hrest_lt _ (steps + 1), hact_split, hWg,
          Finset.union_assoc]
        exact Prod.ext rfl (by omega)
      | auxLit a pos =>
        dsimp only
        have hWg : W g = ∅ := by dsimp [W]; rw [dagGateWitness, hgate]
        rw [ih (Nat.le_of_succ_le hk) rest hrest_lt acc (steps + 1), hact_split, hWg,
          Finset.empty_union]
        exact Prod.ext rfl (by omega)
      | orGate c₁ c₂ =>
        dsimp only
        let cWin : Fin M := if (dpTable g).pickRight then c₂.1 else c₁.1
        have hcWin_lt : cWin.val < k := by
          dsimp [cWin]; split_ifs <;> [exact c₂.2; exact c₁.2]
        have hins_lt : ∀ x ∈ insert cWin rest, x.val < k := by
          intro x hx
          rcases Finset.mem_insert.mp hx with rfl | hxr
          · exact hcWin_lt
          · exact hrest_lt x hxr
        have hWg : W g = W cWin := by
          dsimp [W, cWin]; rw [dagGateWitness, hgate]; split_ifs <;> rfl
        rw [ih (Nat.le_of_succ_le hk) (insert cWin rest) hins_lt acc (steps + 1),
          Finset.biUnion_insert, hact_split, hWg]
        exact Prod.ext rfl (by omega)
      | andGate c₁ c₂ =>
        dsimp only
        have hins_lt : ∀ x ∈ insert c₁.1 (insert c₂.1 rest), x.val < k := by
          intro x hx
          rcases Finset.mem_insert.mp hx with rfl | hx'
          · exact c₁.2
          · rcases Finset.mem_insert.mp hx' with rfl | hxr
            · exact c₂.2
            · exact hrest_lt x hxr
        have hWg : W g = W c₁.1 ∪ W c₂.1 := by
          dsimp [W]; rw [dagGateWitness, hgate]
        rw [ih (Nat.le_of_succ_le hk) (insert c₁.1 (insert c₂.1 rest)) hins_lt acc (steps + 1),
          Finset.biUnion_insert, Finset.biUnion_insert, hact_split, hWg, Finset.union_assoc]
        exact Prod.ext rfl (by omega)
    · have hact_lt : ∀ x ∈ active, x.val < k := by
        intro x hx
        have hlt := hact x hx
        have hval_ne : x.val ≠ k := by
          intro hv
          have hxg : x = g := Fin.ext hv
          exact hg (hxg ▸ hx)
        omega
      change (⟨k, hk⟩ : Fin M) ∉ active at hg
      simp only [reconstructSweepPrefix, hg, ↓reduceIte]
      rw [ih (Nat.le_of_succ_le hk) active hact_lt acc (steps + 1)]
      exact Prod.ext rfl (by omega)

/-- Full single-pass bottom-up DP + single-pass reverse-topological witness extractor on `DNNFDAG`,
returning `(result : Option (ℝ × Finset PhysVar), evalSteps : ℕ, reconSteps : ℕ)`. -/
noncomputable def DNNFDAG.extractForcedMinDP {M : ℕ} {PhysVar AuxVar : Type*}
    [DecidableEq PhysVar] [DecidableEq AuxVar]
    (D : DNNFDAG M PhysVar AuxVar) (w : PhysVar → ℝ) (H : Finset PhysVar) (root : Fin M) :
    Option (ℝ × Finset PhysVar) × ℕ × ℕ :=
  let (dpTable, evalSteps) := buildDPPrefix D.gates w H M le_rfl
  match (dpTable root).val with
  | none => (none, evalSteps, 0)
  | some v_root =>
      let (s_out, reconSteps) :=
        reconstructSweepPrefix D.gates dpTable H M le_rfl {root} ∅ 0
      (some (v_root + setCost w H, s_out ∪ H), evalSteps, reconSteps)

theorem dagDP_sound {M : ℕ} {PhysVar AuxVar : Type*}
    [DecidableEq PhysVar] [DecidableEq AuxVar]
    (D : DNNFDAG M PhysVar AuxVar) (w : PhysVar → ℝ) (H : Finset PhysVar) :
    let dpTable := (buildDPPrefix D.gates w H M le_rfl).1
    ∀ (n : ℕ) (hn : n < M) {v : ℝ},
      (dpTable ⟨n, hn⟩).val = some v →
      let s := dagGateWitness D.gates dpTable H ⟨n, hn⟩
      s ⊆ dagPhysScope D.gates ⟨n, hn⟩ \ H ∧ v = setCost w s ∧
        ∃ y : AuxVar → Bool, dagSat D.gates (fun u ↦ decide (u ∈ s ∪ H)) y ⟨n, hn⟩ = true := by
  intro dpTable n
  induction n using Nat.strong_induction_on with
  | ind n ih =>
    intro hn v hval
    let g : Fin M := ⟨n, hn⟩
    have hcell : dpTable g = evalSingleDAGGate w H (D.gates g) (fun c ↦ dpTable c.1) := by
      simpa [dpTable, g] using buildDPPrefix_eq_evalSingle D.gates w H M le_rfl g
    intro s
    have hs_def : s = dagGateWitness D.gates dpTable H g := rfl
    rw [dagGateWitness] at hs_def
    rw [hcell] at hval
    cases hgate : D.gates g with
    | const b =>
      rw [hgate] at hval hs_def
      cases b <;> simp [evalSingleDAGGate] at hval
      subst hval
      dsimp only at hs_def
      rw [hs_def]
      refine ⟨Finset.empty_subset _, Finset.sum_empty.symm, ⟨fun _ ↦ false, ?_⟩⟩
      rw [dagSat, hgate]
    | physLit u pos =>
      rw [hgate] at hval hs_def
      by_cases huH : u ∈ H
      · cases pos <;> simp [evalSingleDAGGate, huH] at hval
        subst hval; simp only [huH, ↓reduceIte] at hs_def; rw [hs_def]
        refine ⟨Finset.empty_subset _, Finset.sum_empty.symm, ⟨fun _ ↦ false, ?_⟩⟩
        rw [dagSat, hgate]; simp [huH]
      · cases pos <;> simp [evalSingleDAGGate, huH] at hval
        · subst hval; simp only [huH, ↓reduceIte, Bool.false_eq_true] at hs_def; rw [hs_def]
          refine ⟨Finset.empty_subset _, Finset.sum_empty.symm, ⟨fun _ ↦ false, ?_⟩⟩
          rw [dagSat, hgate]; simp [huH]
        · subst hval; simp only [huH, ↓reduceIte] at hs_def; rw [hs_def]
          refine ⟨?_, (Finset.sum_singleton w u).symm, ⟨fun _ ↦ false, ?_⟩⟩
          · rw [dagPhysScope, hgate, Finset.singleton_subset_iff, Finset.mem_sdiff]
            exact ⟨Finset.mem_singleton_self u, huH⟩
          · rw [dagSat, hgate]; simp
    | auxLit a pos =>
      rw [hgate] at hval hs_def
      simp only [evalSingleDAGGate, Option.some.injEq] at hval
      subst hval
      dsimp only at hs_def
      rw [hs_def]
      refine ⟨Finset.empty_subset _, Finset.sum_empty.symm, ⟨fun _ ↦ pos, ?_⟩⟩
      rw [dagSat, hgate]; simp
    | orGate c₁ c₂ =>
      rw [hgate] at hval hs_def
      have hscP : dagPhysScope D.gates g =
          dagPhysScope D.gates c₁.1 ∪ dagPhysScope D.gates c₂.1 := by
        rw [dagPhysScope, hgate]
      have hpick : dpTable g = evalSingleDAGGate (AuxVar := AuxVar) w H
          (.orGate c₁ c₂) (fun c ↦ dpTable c.1) := by
        rwa [hgate] at hcell
      dsimp only [evalSingleDAGGate] at hval hpick
      cases hv₁ : (dpTable c₁.1).val with
      | none =>
        cases hv₂ : (dpTable c₂.1).val with
        | none => rw [hv₁, hv₂] at hval; simp at hval
        | some v₂ =>
          rw [hv₁, hv₂] at hval hpick
          simp only [Option.some.injEq] at hval
          subst hval
          have hpr : (dpTable g).pickRight = true := by rw [hpick]
          simp only [hpr, ↓reduceIte] at hs_def
          rcases ih c₂.1.val c₂.2 c₂.1.2 (by simpa using hv₂) with ⟨hsub₂, hcost₂, ⟨y₂, hy₂⟩⟩
          simp only [Fin.eta] at hsub₂ hcost₂ hy₂
          rw [← hs_def] at hsub₂ hcost₂ hy₂
          refine ⟨Finset.Subset.trans hsub₂
            (by rw [hscP]; exact Finset.sdiff_subset_sdiff Finset.subset_union_right le_rfl),
            hcost₂, ⟨y₂, ?_⟩⟩
          rw [dagSat, hgate]
          dsimp only
          simp only [hy₂, Bool.or_true]
      | some v₁ =>
        cases hv₂ : (dpTable c₂.1).val with
        | none =>
          rw [hv₁, hv₂] at hval hpick
          simp only [Option.some.injEq] at hval
          subst hval
          have hpr : (dpTable g).pickRight = false := by rw [hpick]
          rw [hpr] at hs_def
          simp only [Bool.false_eq_true, ↓reduceIte] at hs_def
          rcases ih c₁.1.val c₁.2 c₁.1.2 (by simpa using hv₁) with ⟨hsub₁, hcost₁, ⟨y₁, hy₁⟩⟩
          simp only [Fin.eta] at hsub₁ hcost₁ hy₁
          rw [← hs_def] at hsub₁ hcost₁ hy₁
          refine ⟨Finset.Subset.trans hsub₁
            (by rw [hscP]; exact Finset.sdiff_subset_sdiff Finset.subset_union_left le_rfl),
            hcost₁, ⟨y₁, ?_⟩⟩
          rw [dagSat, hgate]
          dsimp only
          simp only [hy₁, Bool.true_or]
        | some v₂ =>
          rw [hv₁, hv₂] at hval hpick
          by_cases hle : v₁ ≤ v₂
          · simp only [hle, ↓reduceIte, Option.some.injEq] at hval hpick
            subst hval
            have hpr : (dpTable g).pickRight = false := by rw [hpick]
            rw [hpr] at hs_def
            simp only [Bool.false_eq_true, ↓reduceIte] at hs_def
            rcases ih c₁.1.val c₁.2 c₁.1.2 (by simpa using hv₁) with ⟨hsub₁, hcost₁, ⟨y₁, hy₁⟩⟩
            simp only [Fin.eta] at hsub₁ hcost₁ hy₁
            rw [← hs_def] at hsub₁ hcost₁ hy₁
            refine ⟨Finset.Subset.trans hsub₁
              (by rw [hscP]; exact Finset.sdiff_subset_sdiff Finset.subset_union_left le_rfl),
              hcost₁, ⟨y₁, ?_⟩⟩
            rw [dagSat, hgate]
            dsimp only
            simp only [hy₁, Bool.true_or]
          · simp only [hle, ↓reduceIte, Option.some.injEq] at hval hpick
            subst hval
            have hpr : (dpTable g).pickRight = true := by rw [hpick]
            simp only [hpr, ↓reduceIte] at hs_def
            rcases ih c₂.1.val c₂.2 c₂.1.2 (by simpa using hv₂) with ⟨hsub₂, hcost₂, ⟨y₂, hy₂⟩⟩
            simp only [Fin.eta] at hsub₂ hcost₂ hy₂
            rw [← hs_def] at hsub₂ hcost₂ hy₂
            refine ⟨Finset.Subset.trans hsub₂
              (by rw [hscP]; exact Finset.sdiff_subset_sdiff Finset.subset_union_right le_rfl),
              hcost₂, ⟨y₂, ?_⟩⟩
            rw [dagSat, hgate]
            dsimp only
            simp only [hy₂, Bool.or_true]
    | andGate c₁ c₂ =>
      rw [hgate] at hval hs_def
      rcases D.decomposable g c₁ c₂ hgate with ⟨hdisjP, hdisjA⟩
      have hscP : dagPhysScope D.gates g =
          dagPhysScope D.gates c₁.1 ∪ dagPhysScope D.gates c₂.1 := by
        rw [dagPhysScope, hgate]
      dsimp only [evalSingleDAGGate] at hval
      cases hv₁ : (dpTable c₁.1).val with
      | none => rw [hv₁] at hval; simp at hval
      | some v₁ =>
        cases hv₂ : (dpTable c₂.1).val with
        | none => rw [hv₁, hv₂] at hval; simp at hval
        | some v₂ =>
          rw [hv₁, hv₂] at hval
          simp only [Option.some.injEq] at hval
          subst hval
          rcases ih c₁.1.val c₁.2 c₁.1.2 (by simpa using hv₁) with ⟨hsub₁, hcost₁, ⟨y₁, hy₁⟩⟩
          rcases ih c₂.1.val c₂.2 c₂.1.2 (by simpa using hv₂) with ⟨hsub₂, hcost₂, ⟨y₂, hy₂⟩⟩
          simp only [Fin.eta] at hsub₁ hcost₁ hy₁ hsub₂ hcost₂ hy₂
          let s₁ := dagGateWitness D.gates dpTable H c₁.1
          let s₂ := dagGateWitness D.gates dpTable H c₂.1
          change s₁ ⊆ _ at hsub₁
          change s₂ ⊆ _ at hsub₂
          have hs₁P : s₁ ⊆ dagPhysScope D.gates c₁.1 := Finset.Subset.trans hsub₁ Finset.sdiff_subset
          have hs₂P : s₂ ⊆ dagPhysScope D.gates c₂.1 := Finset.Subset.trans hsub₂ Finset.sdiff_subset
          have hdisj_s : Disjoint s₁ s₂ := Disjoint.mono hs₁P hs₂P hdisjP
          have hsub_u : s ⊆ dagPhysScope D.gates g \ H := by
            rw [hs_def, hscP]
            refine Finset.union_subset ?_ ?_
            · exact Finset.Subset.trans hsub₁
                (Finset.sdiff_subset_sdiff Finset.subset_union_left le_rfl)
            · exact Finset.Subset.trans hsub₂
                (Finset.sdiff_subset_sdiff Finset.subset_union_right le_rfl)
          have hcost_u : v₁ + v₂ = setCost w s := by
            rw [hs_def, hcost₁, hcost₂]
            unfold setCost
            exact (Finset.sum_union hdisj_s).symm
          let y_comb : AuxVar → Bool :=
            fun a ↦ if a ∈ dagAuxScope D.gates c₁.1 then y₁ a else y₂ a
          have hsat₁ : dagSat D.gates (fun u ↦ decide (u ∈ s ∪ H)) y_comb c₁.1 = true := by
            rw [← hy₁]
            have hcng := dagSat_congr D.gates c₁.1.val c₁.1.2
              (x₁ := fun u ↦ decide (u ∈ s ∪ H)) (x₂ := fun u ↦ decide (u ∈ s₁ ∪ H))
              (y₁ := y_comb) (y₂ := y₁)
              (fun u hu ↦ by
                simp only [Fin.eta] at hu
                have hnot₂ : u ∉ s₂ := fun hs2 ↦
                  Finset.disjoint_left.mp hdisjP hu (hs₂P hs2)
                rw [hs_def]
                change decide (u ∈ (s₁ ∪ s₂) ∪ H) = decide (u ∈ s₁ ∪ H)
                simp [Finset.mem_union, hnot₂])
              (fun a ha ↦ by
                simp only [Fin.eta] at ha
                simp [y_comb, ha])
            simpa [Fin.eta] using hcng
          have hsat₂ : dagSat D.gates (fun u ↦ decide (u ∈ s ∪ H)) y_comb c₂.1 = true := by
            rw [← hy₂]
            have hcng := dagSat_congr D.gates c₂.1.val c₂.1.2
              (x₁ := fun u ↦ decide (u ∈ s ∪ H)) (x₂ := fun u ↦ decide (u ∈ s₂ ∪ H))
              (y₁ := y_comb) (y₂ := y₂)
              (fun u hu ↦ by
                simp only [Fin.eta] at hu
                have hnot₁ : u ∉ s₁ := fun hs1 ↦
                  Finset.disjoint_left.mp hdisjP (hs₁P hs1) hu
                rw [hs_def]
                change decide (u ∈ (s₁ ∪ s₂) ∪ H) = decide (u ∈ s₂ ∪ H)
                simp [Finset.mem_union, hnot₁])
              (fun a ha ↦ by
                simp only [Fin.eta] at ha
                have hnotA₁ : a ∉ dagAuxScope D.gates c₁.1 := fun ha1 ↦
                  Finset.disjoint_left.mp hdisjA ha1 ha
                simp [y_comb, hnotA₁])
            simpa [Fin.eta] using hcng
          refine ⟨hsub_u, hcost_u, ⟨y_comb, ?_⟩⟩
          rw [dagSat, hgate]
          dsimp only
          simp only [hsat₁, hsat₂, Bool.true_and]

theorem dagDP_complete_optimal {M : ℕ} {PhysVar AuxVar : Type*}
    [DecidableEq PhysVar] [DecidableEq AuxVar]
    (D : DNNFDAG M PhysVar AuxVar) {w : PhysVar → ℝ} (hw : ∀ u, 0 ≤ w u)
    {H B : Finset PhysVar} (hHB : H ⊆ B) {y : AuxVar → Bool} :
    let dpTable := (buildDPPrefix D.gates w H M le_rfl).1
    ∀ (n : ℕ) (hn : n < M),
      dagSat D.gates (fun u ↦ decide (u ∈ B)) y ⟨n, hn⟩ = true →
      ∃ v : ℝ, (dpTable ⟨n, hn⟩).val = some v ∧
        v ≤ setCost w ((B ∩ dagPhysScope D.gates ⟨n, hn⟩) \ H) := by
  intro dpTable n
  induction n using Nat.strong_induction_on with
  | ind n ih =>
    intro hn hsat
    let g : Fin M := ⟨n, hn⟩
    have hcell : dpTable g = evalSingleDAGGate w H (D.gates g) (fun c ↦ dpTable c.1) := by
      simpa [dpTable, g] using buildDPPrefix_eq_evalSingle D.gates w H M le_rfl g
    rw [dagSat] at hsat
    cases hgate : D.gates g with
    | const b =>
      rw [hgate] at hsat
      cases b
      · simp at hsat
      · refine ⟨0, ?_, setCost_nonneg hw _⟩
        change (dpTable g).val = some 0
        rw [hcell, hgate]; rfl
    | physLit u pos =>
      rw [hgate] at hsat
      by_cases huH : u ∈ H
      · have huB : u ∈ B := hHB huH
        cases pos
        · simp [huB] at hsat
        · refine ⟨0, ?_, setCost_nonneg hw _⟩
          change (dpTable g).val = some 0
          rw [hcell, hgate]; simp [evalSingleDAGGate, huH]
      · cases pos
        · refine ⟨0, ?_, setCost_nonneg hw _⟩
          change (dpTable g).val = some 0
          rw [hcell, hgate]; simp [evalSingleDAGGate, huH]
        · have huB : u ∈ B := by simpa using hsat
          refine ⟨w u, ?_, ?_⟩
          · change (dpTable g).val = some (w u)
            rw [hcell, hgate]; simp [evalSingleDAGGate, huH]
          · have hsc : dagPhysScope D.gates g = {u} := by rw [dagPhysScope, hgate]
            have hset : (B ∩ {u}) \ H = {u} := by
              ext z; simp only [Finset.mem_sdiff, Finset.mem_inter, Finset.mem_singleton]
              exact ⟨fun h ↦ h.1.2, fun h ↦ by subst h; exact ⟨⟨huB, rfl⟩, huH⟩⟩
            change w u ≤ setCost w ((B ∩ dagPhysScope D.gates g) \ H)
            rw [hsc, hset]
            simp [setCost]
    | auxLit a pos =>
      refine ⟨0, ?_, setCost_nonneg hw _⟩
      change (dpTable g).val = some 0
      rw [hcell, hgate]; rfl
    | orGate c₁ c₂ =>
      rw [hgate] at hsat
      have hscP : dagPhysScope D.gates g =
          dagPhysScope D.gates c₁.1 ∪ dagPhysScope D.gates c₂.1 := by
        rw [dagPhysScope, hgate]
      simp only [Bool.or_eq_true] at hsat
      rcases hsat with hsat₁ | hsat₂
      · rcases ih c₁.1.val c₁.2 c₁.1.2 (by simpa using hsat₁) with ⟨v₁, hv₁, hle₁⟩
        simp only [Fin.eta] at hv₁ hle₁
        have hsub₁ : (B ∩ dagPhysScope D.gates c₁.1) \ H ⊆ (B ∩ dagPhysScope D.gates g) \ H := by
          rw [hscP]
          exact Finset.sdiff_subset_sdiff (Finset.inter_subset_inter_left Finset.subset_union_left)
            le_rfl
        have hbound₁ : v₁ ≤ setCost w ((B ∩ dagPhysScope D.gates g) \ H) :=
          le_trans hle₁ (setCost_mono hw hsub₁)
        cases hv₂ : (dpTable c₂.1).val with
        | none =>
          refine ⟨v₁, ?_, hbound₁⟩
          change (dpTable g).val = some v₁
          rw [hcell, hgate]; simp [evalSingleDAGGate, hv₁, hv₂]
        | some v₂ =>
          by_cases hcmp : v₁ ≤ v₂
          · refine ⟨v₁, ?_, hbound₁⟩
            change (dpTable g).val = some v₁
            rw [hcell, hgate]; simp [evalSingleDAGGate, hv₁, hv₂, hcmp]
          · refine ⟨v₂, ?_, by linarith⟩
            change (dpTable g).val = some v₂
            rw [hcell, hgate]; simp [evalSingleDAGGate, hv₁, hv₂, hcmp]
      · rcases ih c₂.1.val c₂.2 c₂.1.2 (by simpa using hsat₂) with ⟨v₂, hv₂, hle₂⟩
        simp only [Fin.eta] at hv₂ hle₂
        have hsub₂ : (B ∩ dagPhysScope D.gates c₂.1) \ H ⊆ (B ∩ dagPhysScope D.gates g) \ H := by
          rw [hscP]
          exact Finset.sdiff_subset_sdiff (Finset.inter_subset_inter_left Finset.subset_union_right)
            le_rfl
        have hbound₂ : v₂ ≤ setCost w ((B ∩ dagPhysScope D.gates g) \ H) :=
          le_trans hle₂ (setCost_mono hw hsub₂)
        cases hv₁ : (dpTable c₁.1).val with
        | none =>
          refine ⟨v₂, ?_, hbound₂⟩
          change (dpTable g).val = some v₂
          rw [hcell, hgate]; simp [evalSingleDAGGate, hv₁, hv₂]
        | some v₁ =>
          by_cases hcmp : v₁ ≤ v₂
          · refine ⟨v₁, ?_, le_trans hcmp hbound₂⟩
            change (dpTable g).val = some v₁
            rw [hcell, hgate]; simp [evalSingleDAGGate, hv₁, hv₂, hcmp]
          · refine ⟨v₂, ?_, hbound₂⟩
            change (dpTable g).val = some v₂
            rw [hcell, hgate]; simp [evalSingleDAGGate, hv₁, hv₂, hcmp]
    | andGate c₁ c₂ =>
      rw [hgate] at hsat
      rcases D.decomposable g c₁ c₂ hgate with ⟨hdisjP, _⟩
      have hscP : dagPhysScope D.gates g =
          dagPhysScope D.gates c₁.1 ∪ dagPhysScope D.gates c₂.1 := by
        rw [dagPhysScope, hgate]
      simp only [Bool.and_eq_true] at hsat
      rcases ih c₁.1.val c₁.2 c₁.1.2 (by simpa using hsat.1) with ⟨v₁, hv₁, hle₁⟩
      rcases ih c₂.1.val c₂.2 c₂.1.2 (by simpa using hsat.2) with ⟨v₂, hv₂, hle₂⟩
      simp only [Fin.eta] at hv₁ hle₁ hv₂ hle₂
      refine ⟨v₁ + v₂, ?_, ?_⟩
      · change (dpTable g).val = some (v₁ + v₂)
        rw [hcell, hgate]; simp [evalSingleDAGGate, hv₁, hv₂]
      · have hd_sub : Disjoint ((B ∩ dagPhysScope D.gates c₁.1) \ H)
            ((B ∩ dagPhysScope D.gates c₂.1) \ H) := by
          rw [Finset.disjoint_left]
          intro u h1 h2
          simp only [Finset.mem_sdiff, Finset.mem_inter] at h1 h2
          exact Finset.disjoint_left.mp hdisjP h1.1.2 h2.1.2
        have hu_eq : ((B ∩ dagPhysScope D.gates c₁.1) \ H) ∪
            ((B ∩ dagPhysScope D.gates c₂.1) \ H) =
              (B ∩ dagPhysScope D.gates g) \ H := by
          rw [hscP]
          ext u; simp only [Finset.mem_union, Finset.mem_sdiff, Finset.mem_inter]; tauto
        have hsum : setCost w ((B ∩ dagPhysScope D.gates c₁.1) \ H) +
            setCost w ((B ∩ dagPhysScope D.gates c₂.1) \ H) =
              setCost w ((B ∩ dagPhysScope D.gates g) \ H) := by
          unfold setCost
          rw [← Finset.sum_union hd_sub, hu_eq]
        change v₁ + v₂ ≤ setCost w ((B ∩ dagPhysScope D.gates g) \ H)
        linarith

/-- Theorem 4B(2a) Shared-Gate Decomposable DNNF DAG Single-Pass Tropical DP Extraction
(Vol. I Eq. 4.5m & Vol. III §D.7(2)):
On any `M`-gate topologically ordered decomposable `DNNFDAG` (`w ≥ 0`, WITHOUT determinism `d-`
or smoothness), `D.extractForcedMinDP w H root` performs **exactly `M` forward gate evaluations**
and **at most `M` reverse-topological reconstruction steps** (zero exponential tree unfolding!) and:
1. When returning `some (optCost, A_star)`: `reconSteps = M`, `H ⊆ A_star`,
   `optCost = setCost w A_star`, `A_star` satisfies `root`, and `setCost w A_star ≤ setCost w B`
   for EVERY satisfying physical support `B ⊇ H`;
2. When returning `none`: `reconSteps = 0` and NO physical support `B ⊇ H` satisfies `root`. -/
theorem thm4B_2_shared_gate_dnnf_dag_dp_extraction {M : ℕ} {PhysVar AuxVar : Type*}
    [DecidableEq PhysVar] [DecidableEq AuxVar]
    (D : DNNFDAG M PhysVar AuxVar) {w : PhysVar → ℝ} (hw : ∀ u, 0 ≤ w u)
    (H : Finset PhysVar) (root : Fin M) :
    let out := D.extractForcedMinDP w H root
    out.2.1 = M ∧ out.2.2 ≤ M ∧
    (∀ optCost A_star, out.1 = some (optCost, A_star) →
      out.2.2 = M ∧ H ⊆ A_star ∧ optCost = setCost w A_star ∧
        (∃ y : AuxVar → Bool, D.sat root (fun u ↦ decide (u ∈ A_star)) y = true) ∧
        ∀ (B : Finset PhysVar) (y : AuxVar → Bool), H ⊆ B →
          D.sat root (fun u ↦ decide (u ∈ B)) y = true → setCost w A_star ≤ setCost w B) ∧
    (out.1 = none →
      out.2.2 = 0 ∧
        ∀ (B : Finset PhysVar) (y : AuxVar → Bool), H ⊆ B →
          D.sat root (fun u ↦ decide (u ∈ B)) y = false) := by
  intro out
  let dpBuild := buildDPPrefix D.gates w H M le_rfl
  have hsteps_eval : dpBuild.2 = M := buildDPPrefix_steps D.gates w H M le_rfl
  have hsweep_spec :
      reconstructSweepPrefix D.gates dpBuild.1 H M le_rfl {root} ∅ 0 =
        (dagGateWitness D.gates dpBuild.1 H root, M) := by
    have hsp := reconstructSweepPrefix_spec D.gates dpBuild.1 H M le_rfl {root}
      (fun x hx ↦ by rw [Finset.mem_singleton.mp hx]; exact root.2) ∅ 0
    simpa using hsp
  dsimp only [out, DNNFDAG.extractForcedMinDP]
  change (match (dpBuild.1 root).val with
    | none => (none, dpBuild.2, 0)
    | some v_root =>
        let (s_out, reconSteps) :=
          reconstructSweepPrefix D.gates dpBuild.1 H M le_rfl {root} ∅ 0
        (some (v_root + setCost w H, s_out ∪ H), dpBuild.2, reconSteps)).2.1 = M ∧ _
  cases hroot : (dpBuild.1 root).val with
  | none =>
    simp only [hsteps_eval, Nat.zero_le, true_and, reduceCtorEq, IsEmpty.forall_iff, implies_true,
      true_implies]
    intro B y hHB
    unfold DNNFDAG.sat
    by_contra htrue
    have hsatB : dagSat D.gates (fun u ↦ decide (u ∈ B)) y root = true :=
      Bool.eq_true_of_not_eq_false htrue
    rcases dagDP_complete_optimal D hw hHB root.val root.2 (by simpa using hsatB) with
      ⟨v', hv', _⟩
    simp only [Fin.eta] at hv'
    change (dpBuild.1 root).val = some v' at hv'
    rw [hroot] at hv'
    simp at hv'
  | some v_root =>
    rw [hsweep_spec]
    simp only [hsteps_eval, le_rfl, Option.some.injEq, Prod.mk.injEq, reduceCtorEq,
      IsEmpty.forall_iff, true_and, and_true]
    intro optCost A_star hEq
    rcases hEq with ⟨rfl, rfl⟩
    have hsound := dagDP_sound D w H root.val root.2 (v := v_root) (by simpa using hroot)
    simp only [Fin.eta] at hsound
    rcases hsound with ⟨hsub_s, hv_eq, hsat_s⟩
    let s := dagGateWitness D.gates dpBuild.1 H root
    change s ⊆ _ at hsub_s
    change v_root = setCost w s at hv_eq
    have hdisj_sH : Disjoint s H := by
      rw [Finset.disjoint_left]
      intro u hus huH
      exact (Finset.mem_sdiff.mp (hsub_s hus)).2 huH
    have hcost_u : v_root + setCost w H = setCost w (s ∪ H) := by
      rw [hv_eq]
      unfold setCost
      exact (Finset.sum_union hdisj_sH).symm
    refine ⟨Finset.subset_union_right, hcost_u, hsat_s, fun B y hHB hsatB ↦ ?_⟩
    rcases dagDP_complete_optimal D hw hHB root.val root.2 (by simpa [DNNFDAG.sat] using hsatB) with
      ⟨v', hv', hle'⟩
    simp only [Fin.eta] at hv' hle'
    change (dpBuild.1 root).val = some v' at hv'
    rw [hroot] at hv'
    have hv_eq' : v_root = v' := Option.some.inj hv'
    rw [← hcost_u, hv_eq']
    have hd_rem : Disjoint ((B ∩ dagPhysScope D.gates root) \ H) H := Finset.sdiff_disjoint
    have hsub_B : ((B ∩ dagPhysScope D.gates root) \ H) ∪ H ⊆ B :=
      Finset.union_subset
        (Finset.Subset.trans Finset.sdiff_subset Finset.inter_subset_left) hHB
    have hsum_B : setCost w ((B ∩ dagPhysScope D.gates root) \ H) + setCost w H ≤ setCost w B := by
      have hun : setCost w ((B ∩ dagPhysScope D.gates root) \ H) + setCost w H =
          setCost w (((B ∩ dagPhysScope D.gates root) \ H) ∪ H) := by
        unfold setCost
        exact (Finset.sum_union hd_rem).symm
      rw [hun]
      exact setCost_mono hw hsub_B
    linarith

/-- Forced minimum extraction using the array implementation and the existing reverse
topological pointer sweep.  Every child lookup during the forward pass is array-backed. -/
noncomputable def DNNFDAG.extractForcedMinArrayDP {M : ℕ} {PhysVar AuxVar : Type*}
    [DecidableEq PhysVar] [DecidableEq AuxVar]
    (D : DNNFDAG M PhysVar AuxVar) (w : PhysVar → ℝ) (H : Finset PhysVar) (root : Fin M) :
    Option (ℝ × Finset PhysVar) × ℕ × ℕ :=
  let arr := buildDPArray D.gates w H M le_rfl
  let dpTable : Fin M → DAGDPCell := fun g ↦ arr.1[g.val]'(by rw [arr.2]; exact g.2)
  match (dpTable root).val with
  | none => (none, M, 0)
  | some v_root =>
      let (s_out, reconSteps) :=
        reconstructSweepPrefix D.gates dpTable H M le_rfl {root} ∅ 0
      (some (v_root + setCost w H, s_out ∪ H), M, reconSteps)

theorem DNNFDAG.extractForcedMinArrayDP_eq {M : ℕ} {PhysVar AuxVar : Type*}
    [DecidableEq PhysVar] [DecidableEq AuxVar]
    (D : DNNFDAG M PhysVar AuxVar) (w : PhysVar → ℝ) (H : Finset PhysVar) (root : Fin M) :
    D.extractForcedMinArrayDP w H root = D.extractForcedMinDP w H root := by
  have htable :
      (fun g : Fin M ↦ (buildDPArray D.gates w H M le_rfl).1[g.val]'(by
        rw [(buildDPArray D.gates w H M le_rfl).2]; exact g.2)) =
      (buildDPPrefix D.gates w H M le_rfl).1 := by
    funext g
    exact buildDPArray_eq_prefix D.gates w H M le_rfl g
  unfold DNNFDAG.extractForcedMinArrayDP DNNFDAG.extractForcedMinDP
  dsimp only
  rw [htable, buildDPPrefix_steps]
  rw [buildDPArray_eq_prefix D.gates w H M le_rfl root]

/-- Array-based extraction is sound, complete, and optimal, with `M` evaluations and at
most `M` reverse-sweep steps, including DAGs whose tree unfolding is exponential. -/
theorem thm4B_2_array_dag_extraction {M : ℕ} {PhysVar AuxVar : Type*}
    [DecidableEq PhysVar] [DecidableEq AuxVar]
    (D : DNNFDAG M PhysVar AuxVar) {w : PhysVar → ℝ} (hw : ∀ u, 0 ≤ w u)
    (H : Finset PhysVar) (root : Fin M) :
    let out := D.extractForcedMinArrayDP w H root
    out.2.1 = M ∧ out.2.2 ≤ M ∧
      (∀ optCost A_star, out.1 = some (optCost, A_star) →
        H ⊆ A_star ∧ optCost = setCost w A_star ∧
          (∃ y : AuxVar → Bool, D.sat root (fun u ↦ decide (u ∈ A_star)) y = true) ∧
          ∀ B y, H ⊆ B → D.sat root (fun u ↦ decide (u ∈ B)) y = true →
            setCost w A_star ≤ setCost w B) ∧
      (out.1 = none → ∀ B y, H ⊆ B →
        D.sat root (fun u ↦ decide (u ∈ B)) y = false) := by
  rw [D.extractForcedMinArrayDP_eq]
  have h := thm4B_2_shared_gate_dnnf_dag_dp_extraction D hw H root
  exact ⟨h.1, h.2.1, fun v A heq ↦ (h.2.2.1 v A heq).2,
    fun heq ↦ (h.2.2.2 heq).2⟩

/-- Context residual weights link the actual shared-gate array extractor to `C_τ`, with
an argmin support and an existential auxiliary assignment, not just a scalar recurrence. -/
theorem thm4B_2_array_context_argmin {M : ℕ} {PhysVar AuxVar : Type*}
    [DecidableEq PhysVar] [DecidableEq AuxVar]
    (D : DNNFDAG M PhysVar AuxVar) {w : PhysVar → ℝ} (hw : ∀ u, 0 ≤ w u)
    (V : Finset PhysVar) (τ : ℝ) (root : Fin M)
    (hne : ∃ B : Finset PhysVar, ∃ y : AuxVar → Bool,
      D.sat root (fun u ↦ decide (u ∈ B)) y = true) :
    let residual : PhysVar → ℝ := fun u ↦ if u ∈ V then 0 else w u
    ∃ v A, (D.extractForcedMinArrayDP residual ∅ root).1 = some (v, A) ∧
      (∃ y : AuxVar → Bool, D.sat root (fun u ↦ decide (u ∈ A)) y = true) ∧
      v + τ * setCost w V = paramCost w τ A V ∧
      ∀ B y, D.sat root (fun u ↦ decide (u ∈ B)) y = true →
        paramCost w τ A V ≤ paramCost w τ B V := by
  intro residual
  have hres : ∀ u, 0 ≤ residual u := by intro u; dsimp [residual]; split_ifs <;> simp [hw]
  have hcost : ∀ A, setCost residual A = setCost w (A \ V) := by
    intro A
    unfold setCost
    calc (∑ u ∈ A, residual u) = ∑ u ∈ A \ V, residual u := by
            symm
            apply Finset.sum_subset Finset.sdiff_subset
            intro u hu hn
            have huV : u ∈ V := by
              by_contra hnot
              exact hn (Finset.mem_sdiff.mpr ⟨hu, hnot⟩)
            simp [residual, huV]
      _ = ∑ u ∈ A \ V, w u := by
            apply Finset.sum_congr rfl
            intro u hu
            simp [residual, (Finset.mem_sdiff.mp hu).2]
  have h := thm4B_2_array_dag_extraction D hres ∅ root
  cases hout : (D.extractForcedMinArrayDP residual ∅ root).1 with
  | none =>
      rcases hne with ⟨B, y, hsat⟩
      have hfalse := h.2.2.2 hout B y (Finset.empty_subset _)
      rw [hsat] at hfalse
      contradiction
  | some pair =>
      rcases pair with ⟨v, A⟩
      rcases h.2.2.1 v A hout with ⟨_, hv, hsat, hmin⟩
      refine ⟨v, A, rfl, hsat, ?_, ?_⟩
      · rw [hv, hcost, paramCost]
      · intro B y hB
        have hle := hmin B y (Finset.empty_subset _) hB
        rw [hcost A, hcost B] at hle
        dsimp only [paramCost]
        linarith

/-- Rooted width-bounded tree decomposition of a Boolean constraint system over physical resource
variables `U` (Vol. I Theorem 4B(2b) & Vol. III §D.7(2)). -/
inductive TDTree (U : Type*) : Type _
  | leaf (bag : Finset U) (localValid : (U → Bool) → Bool) : TDTree U
  | unary (bag : Finset U) (localValid : (U → Bool) → Bool) (child : TDTree U) : TDTree U
  | join (bag : Finset U) (localValid : (U → Bool) → Bool) (left right : TDTree U) : TDTree U

def TDTree.rootBag {U : Type*} : TDTree U → Finset U
  | .leaf bag _ => bag
  | .unary bag _ _ => bag
  | .join bag _ _ _ => bag

def TDTree.subtreeVars {U : Type*} [DecidableEq U] : TDTree U → Finset U
  | .leaf bag _ => bag
  | .unary bag _ child => bag ∪ child.subtreeVars
  | .join bag _ left right => bag ∪ left.subtreeVars ∪ right.subtreeVars

def TDTree.sat {U : Type*} (x : U → Bool) : TDTree U → Bool
  | .leaf _ loc => loc x
  | .unary _ loc child => loc x && child.sat x
  | .join _ loc left right => loc x && left.sat x && right.sat x

/-- Running-intersection & local-scope validity predicate: enforces physical-identity consistency
across bags so every variable shared across branches or re-referenced by an ancestor bag lies in
the separating bag intersection. -/
def TDTree.ValidDecomp {U : Type*} [DecidableEq U] : TDTree U → Prop
  | .leaf bag loc => ∀ x₁ x₂ : U → Bool, (∀ u ∈ bag, x₁ u = x₂ u) → loc x₁ = loc x₂
  | .unary bag loc child =>
      (∀ x₁ x₂ : U → Bool, (∀ u ∈ bag, x₁ u = x₂ u) → loc x₁ = loc x₂) ∧
        child.ValidDecomp ∧ child.subtreeVars ∩ bag ⊆ child.rootBag
  | .join bag loc left right =>
      (∀ x₁ x₂ : U → Bool, (∀ u ∈ bag, x₁ u = x₂ u) → loc x₁ = loc x₂) ∧
        left.ValidDecomp ∧ right.ValidDecomp ∧
        left.subtreeVars ∩ bag ⊆ left.rootBag ∧
        right.subtreeVars ∩ bag ⊆ right.rootBag ∧
        left.subtreeVars ∩ right.subtreeVars ⊆ bag

/-- Treewidth `≤ t` predicate (`|bag| ≤ t + 1` at every decomposition node). -/
def TDTree.WidthBound {U : Type*} (t : ℕ) : TDTree U → Prop
  | .leaf bag _ => bag.card ≤ t + 1
  | .unary bag _ child => bag.card ≤ t + 1 ∧ child.WidthBound t
  | .join bag _ left right => bag.card ≤ t + 1 ∧ left.WidthBound t ∧ right.WidthBound t

theorem TDTree.rootBag_subset_subtreeVars {U : Type*} [DecidableEq U] (T : TDTree U) :
    T.rootBag ⊆ T.subtreeVars := by
  cases T with
  | leaf _ _ => exact le_rfl
  | unary _ _ _ => exact Finset.subset_union_left
  | join _ _ _ _ => exact Finset.Subset.trans Finset.subset_union_left Finset.subset_union_left

theorem TDTree.sat_congr {U : Type*} [DecidableEq U] (T : TDTree U) (hv : T.ValidDecomp)
    {x₁ x₂ : U → Bool} (hx : ∀ u ∈ T.subtreeVars, x₁ u = x₂ u) :
    T.sat x₁ = T.sat x₂ := by
  induction T with
  | leaf bag loc =>
    exact hv x₁ x₂ hx
  | unary bag loc child ih =>
    rcases hv with ⟨hloc, hvc, _⟩
    simp only [TDTree.sat]
    rw [hloc x₁ x₂ (fun u hu ↦ hx u (Finset.mem_union_left _ hu)),
        ih hvc (fun u hu ↦ hx u (Finset.mem_union_right _ hu))]
  | join bag loc left right ihL ihR =>
    rcases hv with ⟨hloc, hvL, hvR, _, _, _⟩
    simp only [TDTree.sat]
    rw [hloc x₁ x₂ (fun u hu ↦ hx u (Finset.mem_union_left _ (Finset.mem_union_left _ hu))),
        ihL hvL (fun u hu ↦ hx u (Finset.mem_union_left _ (Finset.mem_union_right _ hu))),
        ihR hvR (fun u hu ↦ hx u (Finset.mem_union_right _ hu))]

/-- Tropical minimum over a finite candidate set `S` of `Option ℝ` values (`none = +∞`). -/
noncomputable def minOverFinset {α : Type*} (S : Finset α) (f : α → Option ℝ) : Option ℝ := by
  classical
  let active := S.filter fun a ↦ (f a).isSome
  exact if h : active.Nonempty then
    some (active.inf' h fun a ↦ (f a).getD 0)
  else
    none

theorem minOverFinset_eq_some_witness {α : Type*} {S : Finset α} {f : α → Option ℝ} {v : ℝ}
    (hmin : minOverFinset S f = some v) :
    ∃ a ∈ S, f a = some v := by
  classical
  unfold minOverFinset at hmin
  let active := S.filter fun a ↦ (f a).isSome
  by_cases hne : active.Nonempty
  · simp only [active, hne, ↓reduceDIte, Option.some.injEq] at hmin
    rcases Finset.exists_mem_eq_inf' hne (fun a ↦ (f a).getD 0) with ⟨a₀, ha₀, heq⟩
    rcases Finset.mem_filter.mp ha₀ with ⟨ha₀_S, hsome⟩
    rcases Option.isSome_iff_exists.mp hsome with ⟨val₀, hfa₀⟩
    refine ⟨a₀, ha₀_S, ?_⟩
    rw [hfa₀, ← hmin, heq, hfa₀]
    rfl
  · simp [active, hne] at hmin

theorem minOverFinset_le_of_mem {α : Type*} {S : Finset α} {f : α → Option ℝ}
    {a : α} (ha : a ∈ S) {va : ℝ} (hfa : f a = some va) :
    ∃ v : ℝ, minOverFinset S f = some v ∧ v ≤ va := by
  classical
  unfold minOverFinset
  let active := S.filter fun x ↦ (f x).isSome
  have ha_act : a ∈ active := Finset.mem_filter.mpr ⟨ha, by simp [hfa]⟩
  have hne : active.Nonempty := ⟨a, ha_act⟩
  refine ⟨active.inf' hne fun x ↦ (f x).getD 0, by simp [active, hne], ?_⟩
  have hle := Finset.inf'_le (fun x ↦ (f x).getD 0) ha_act
  rw [hfa] at hle
  exact hle

/-- Tree-decomposition tropical edge transition enforcing physical-identity consistency
`S_c ∩ parentBag = S_parent ∩ child.rootBag` on the bag intersection and charging newly forgotten
variables `S_c \ parentBag` once. -/
noncomputable def tdEdgeTrans {U : Type*} [DecidableEq U]
    (w : U → ℝ) (H parentBag : Finset U) (child : TDTree U)
    (childDP : Finset U → Option ℝ) (S_parent : Finset U) : Option ℝ :=
  let candidates := ((child.rootBag \ H).powerset).filter fun S_c ↦
    S_c ∩ parentBag = S_parent ∩ child.rootBag
  minOverFinset candidates fun S_c ↦
    (childDP S_c).map fun v_c ↦ v_c + setCost w (S_c \ parentBag)

/-- Tree-decomposition bottom-up tropical `(min, +)` DP over bag assignments `S_bag ⊆ T.rootBag \ H`. -/
noncomputable def tdSubtreeDP {U : Type*} [DecidableEq U] (w : U → ℝ) (H : Finset U) :
    TDTree U → Finset U → Option ℝ
  | .leaf bag loc, S_bag =>
      if loc (fun u ↦ decide (u ∈ S_bag ∪ (bag ∩ H))) then some 0 else none
  | .unary bag loc child, S_bag =>
      if loc (fun u ↦ decide (u ∈ S_bag ∪ (bag ∩ H))) then
        tdEdgeTrans w H bag child (tdSubtreeDP w H child) S_bag
      else
        none
  | .join bag loc left right, S_bag =>
      if loc (fun u ↦ decide (u ∈ S_bag ∪ (bag ∩ H))) then
        match tdEdgeTrans w H bag left (tdSubtreeDP w H left) S_bag,
              tdEdgeTrans w H bag right (tdSubtreeDP w H right) S_bag with
        | some vL, some vR => some (vL + vR)
        | _, _ => none
      else
        none

/-- Root minimum forced-inclusion support value extracted via tree-decomposition tropical DP. -/
noncomputable def TDTree.extractForcedMinVal {U : Type*} [DecidableEq U]
    (T : TDTree U) (w : U → ℝ) (H : Finset U) : Option ℝ :=
  minOverFinset ((T.rootBag \ H).powerset) fun S_root ↦
    (tdSubtreeDP w H T S_root).map fun v_root ↦ v_root + setCost w S_root + setCost w H

theorem tdSubtreeDP_sound {U : Type*} [DecidableEq U]
    (T : TDTree U) (hv : T.ValidDecomp) (w : U → ℝ) (H : Finset U) :
    ∀ {S_bag : Finset U} (_ : S_bag ⊆ T.rootBag \ H) {v : ℝ},
      tdSubtreeDP w H T S_bag = some v →
      ∃ B_sub ⊆ T.subtreeVars \ H,
        B_sub ∩ T.rootBag = S_bag ∧
        v = setCost w (B_sub \ T.rootBag) ∧
        T.sat (fun u ↦ decide (u ∈ B_sub ∪ H)) = true := by
  induction T with
  | leaf bag loc =>
    intro S_bag hS_sub v hdp
    simp only [tdSubtreeDP] at hdp
    by_cases hloc : loc (fun u ↦ decide (u ∈ S_bag ∪ (bag ∩ H))) = true
    · simp only [hloc, ↓reduceIte, Option.some.injEq] at hdp
      subst hdp
      have hSB_bag : S_bag ⊆ bag := Finset.Subset.trans hS_sub Finset.sdiff_subset
      refine ⟨S_bag, hS_sub, Finset.inter_eq_left.mpr hSB_bag, ?_, ?_⟩
      · change 0 = setCost w (S_bag \ bag)
        rw [Finset.sdiff_eq_empty_iff_subset.mpr hSB_bag]
        exact Finset.sum_empty.symm
      · simp only [TDTree.sat]
        rw [← hloc]
        refine hv _ _ fun u hu ↦ ?_
        simp [Finset.mem_union, Finset.mem_inter, hu]
    · simp only [hloc, ↓reduceIte, reduceCtorEq] at hdp
  | unary bag loc child ih =>
    rcases hv with ⟨hloc_cng, hv_c, hrip_c⟩
    intro S_bag hS_sub v hdp
    simp only [tdSubtreeDP] at hdp
    by_cases hloc : loc (fun u ↦ decide (u ∈ S_bag ∪ (bag ∩ H))) = true
    · simp only [hloc, ↓reduceIte] at hdp
      rcases minOverFinset_eq_some_witness hdp with ⟨S_c, hSc_mem, hmap⟩
      rcases Finset.mem_filter.mp hSc_mem with ⟨hSc_pow, hSc_cons⟩
      have hSc_sub : S_c ⊆ child.rootBag \ H := Finset.mem_powerset.mp hSc_pow
      cases hdp_c : tdSubtreeDP w H child S_c with
      | none => rw [hdp_c] at hmap; simp at hmap
      | some v_c =>
        rw [hdp_c] at hmap
        simp only [Option.map_some, Option.some.injEq] at hmap
        rcases ih hv_c hSc_sub hdp_c with ⟨B_c, hBc_sub, hBc_tr, hv_c_eq, hsat_c⟩
        let B_sub := B_c ∪ S_bag
        have hSB_bag : S_bag ⊆ bag := Finset.Subset.trans hS_sub Finset.sdiff_subset
        have hBc_vars : B_c ⊆ child.subtreeVars := Finset.Subset.trans hBc_sub Finset.sdiff_subset
        have hBc_bag_sub : B_c ∩ bag ⊆ S_bag := by
          intro u hu
          rcases Finset.mem_inter.mp hu with ⟨huBc, huBag⟩
          have hu_cr : u ∈ child.rootBag := hrip_c (Finset.mem_inter.mpr ⟨hBc_vars huBc, huBag⟩)
          have hu_Sc : u ∈ S_c := hBc_tr ▸ Finset.mem_inter.mpr ⟨huBc, hu_cr⟩
          have hu_int : u ∈ S_c ∩ bag := Finset.mem_inter.mpr ⟨hu_Sc, huBag⟩
          rw [hSc_cons] at hu_int
          exact (Finset.mem_inter.mp hu_int).1
        have hBsub_vars : B_sub ⊆ (bag ∪ child.subtreeVars) \ H := by
          refine Finset.union_subset ?_ ?_
          · exact Finset.Subset.trans hBc_sub
              (Finset.sdiff_subset_sdiff Finset.subset_union_right le_rfl)
          · exact Finset.Subset.trans hS_sub
              (Finset.sdiff_subset_sdiff Finset.subset_union_left le_rfl)
        have hBsub_tr : B_sub ∩ bag = S_bag := by
          ext u
          simp only [B_sub, Finset.mem_inter, Finset.mem_union]
          exact ⟨fun ⟨h1, h2⟩ ↦ h1.elim (fun hbc ↦ hBc_bag_sub (Finset.mem_inter.mpr ⟨hbc, h2⟩)) id,
            fun hs ↦ ⟨Or.inr hs, hSB_bag hs⟩⟩
        have hBsub_sdiff : B_sub \ bag = (B_c \ child.rootBag) ∪ (S_c \ bag) := by
          ext u
          simp only [B_sub, Finset.mem_sdiff, Finset.mem_union]
          constructor
          · rintro ⟨huBc | huSb, hnbag⟩
            · by_cases hcr : u ∈ child.rootBag
              · exact Or.inr ⟨hBc_tr ▸ Finset.mem_inter.mpr ⟨huBc, hcr⟩, hnbag⟩
              · exact Or.inl ⟨huBc, hcr⟩
            · exact (hnbag (hSB_bag huSb)).elim
          · rintro (⟨huBc, hncr⟩ | ⟨huSc, hnbag⟩)
            · refine ⟨Or.inl huBc, fun hbag ↦ hncr ?_⟩
              exact hrip_c (Finset.mem_inter.mpr ⟨hBc_vars huBc, hbag⟩)
            · have huBc : u ∈ B_c := (Finset.mem_inter.mp (hBc_tr.symm ▸ huSc)).1
              exact ⟨Or.inl huBc, hnbag⟩
        have hd_sdiff : Disjoint (B_c \ child.rootBag) (S_c \ bag) := by
          rw [Finset.disjoint_left]
          intro u h1 h2
          have hSc_cr : S_c ⊆ child.rootBag := Finset.Subset.trans hSc_sub Finset.sdiff_subset
          exact (Finset.mem_sdiff.mp h1).2 (hSc_cr (Finset.mem_sdiff.mp h2).1)
        have hcost_eq : v = setCost w (B_sub \ bag) := by
          rw [← hmap, hv_c_eq, hBsub_sdiff]
          unfold setCost
          exact (Finset.sum_union hd_sdiff).symm
        have hsat_child' : child.sat (fun u ↦ decide (u ∈ B_sub ∪ H)) = true := by
          rw [← hsat_c]
          refine child.sat_congr hv_c fun u hu_cv ↦ ?_
          have hSb_in_Bc : u ∈ S_bag → u ∈ B_c := by
            intro huSb
            have hu_cr : u ∈ child.rootBag :=
              hrip_c (Finset.mem_inter.mpr ⟨hu_cv, hSB_bag huSb⟩)
            have hu_int : u ∈ S_bag ∩ child.rootBag := Finset.mem_inter.mpr ⟨huSb, hu_cr⟩
            rw [← hSc_cons] at hu_int
            have huSc : u ∈ S_c := (Finset.mem_inter.mp hu_int).1
            exact (Finset.mem_inter.mp (hBc_tr.symm ▸ huSc)).1
          dsimp [B_sub]
          by_cases huSb : u ∈ S_bag
          · simp [Finset.mem_union, huSb, hSb_in_Bc huSb]
          · simp [Finset.mem_union, huSb]
        have hloc' : loc (fun u ↦ decide (u ∈ B_sub ∪ H)) = true := by
          rw [← hloc]
          refine hloc_cng _ _ fun u hu_bag ↦ ?_
          have hiff : u ∈ B_sub ↔ u ∈ S_bag := by
            constructor
            · intro huBs; exact hBsub_tr ▸ Finset.mem_inter.mpr ⟨huBs, hu_bag⟩
            · intro huSb; exact Finset.mem_union_right _ huSb
          simp [Finset.mem_union, Finset.mem_inter, hu_bag, hiff]
        exact ⟨B_sub, hBsub_vars, hBsub_tr, hcost_eq,
          by simp only [TDTree.sat, hloc', hsat_child', Bool.true_and]⟩
    · simp only [hloc, ↓reduceIte, reduceCtorEq] at hdp
  | join bag loc left right ihL ihR =>
    rcases hv with ⟨hloc_cng, hvL, hvR, hripL, hripR, hripLR⟩
    intro S_bag hS_sub v hdp
    simp only [tdSubtreeDP] at hdp
    by_cases hloc : loc (fun u ↦ decide (u ∈ S_bag ∪ (bag ∩ H))) = true
    · simp only [hloc, ↓reduceIte] at hdp
      cases htrL : tdEdgeTrans w H bag left (tdSubtreeDP w H left) S_bag with
      | none => rw [htrL] at hdp; simp at hdp
      | some wL =>
        cases htrR : tdEdgeTrans w H bag right (tdSubtreeDP w H right) S_bag with
        | none => rw [htrL, htrR] at hdp; simp at hdp
        | some wR =>
          rw [htrL, htrR] at hdp
          simp only [Option.some.injEq] at hdp
          rcases minOverFinset_eq_some_witness htrL with ⟨SL, hSL_mem, hmapL⟩
          rcases Finset.mem_filter.mp hSL_mem with ⟨hSL_pow, hSL_cons⟩
          have hSL_sub : SL ⊆ left.rootBag \ H := Finset.mem_powerset.mp hSL_pow
          cases hdpL : tdSubtreeDP w H left SL with
          | none => rw [hdpL] at hmapL; simp at hmapL
          | some vL =>
            rw [hdpL] at hmapL; simp only [Option.map_some, Option.some.injEq] at hmapL
            rcases minOverFinset_eq_some_witness htrR with ⟨SR, hSR_mem, hmapR⟩
            rcases Finset.mem_filter.mp hSR_mem with ⟨hSR_pow, hSR_cons⟩
            have hSR_sub : SR ⊆ right.rootBag \ H := Finset.mem_powerset.mp hSR_pow
            cases hdpR : tdSubtreeDP w H right SR with
            | none => rw [hdpR] at hmapR; simp at hmapR
            | some vR =>
              rw [hdpR] at hmapR; simp only [Option.map_some, Option.some.injEq] at hmapR
              rcases ihL hvL hSL_sub hdpL with ⟨BL, hBL_sub, hBL_tr, hvL_eq, hsatL⟩
              rcases ihR hvR hSR_sub hdpR with ⟨BR, hBR_sub, hBR_tr, hvR_eq, hsatR⟩
              let B_sub := BL ∪ BR ∪ S_bag
              have hSB_bag : S_bag ⊆ bag := Finset.Subset.trans hS_sub Finset.sdiff_subset
              have hBL_vars : BL ⊆ left.subtreeVars := Finset.Subset.trans hBL_sub Finset.sdiff_subset
              have hBR_vars : BR ⊆ right.subtreeVars := Finset.Subset.trans hBR_sub Finset.sdiff_subset
              have hBL_bag_sub : BL ∩ bag ⊆ S_bag := by
                intro u hu
                rcases Finset.mem_inter.mp hu with ⟨huB, huBag⟩
                have hu_r : u ∈ left.rootBag := hripL (Finset.mem_inter.mpr ⟨hBL_vars huB, huBag⟩)
                have hu_S : u ∈ SL ∩ bag :=
                  Finset.mem_inter.mpr ⟨hBL_tr ▸ Finset.mem_inter.mpr ⟨huB, hu_r⟩, huBag⟩
                rw [hSL_cons] at hu_S
                exact (Finset.mem_inter.mp hu_S).1
              have hBR_bag_sub : BR ∩ bag ⊆ S_bag := by
                intro u hu
                rcases Finset.mem_inter.mp hu with ⟨huB, huBag⟩
                have hu_r : u ∈ right.rootBag := hripR (Finset.mem_inter.mpr ⟨hBR_vars huB, huBag⟩)
                have hu_S : u ∈ SR ∩ bag :=
                  Finset.mem_inter.mpr ⟨hBR_tr ▸ Finset.mem_inter.mpr ⟨huB, hu_r⟩, huBag⟩
                rw [hSR_cons] at hu_S
                exact (Finset.mem_inter.mp hu_S).1
              have hBsub_vars : B_sub ⊆ (bag ∪ left.subtreeVars ∪ right.subtreeVars) \ H := by
                refine Finset.union_subset (Finset.union_subset ?_ ?_) ?_
                · exact Finset.Subset.trans hBL_sub (Finset.sdiff_subset_sdiff
                    (Finset.Subset.trans Finset.subset_union_right Finset.subset_union_left) le_rfl)
                · exact Finset.Subset.trans hBR_sub
                    (Finset.sdiff_subset_sdiff Finset.subset_union_right le_rfl)
                · exact Finset.Subset.trans hS_sub (Finset.sdiff_subset_sdiff
                    (Finset.Subset.trans Finset.subset_union_left Finset.subset_union_left) le_rfl)
              have hBsub_tr : B_sub ∩ bag = S_bag := by
                ext u
                simp only [B_sub, Finset.mem_inter, Finset.mem_union]
                constructor
                · rintro ⟨(hL | hR) | hS, hbag⟩
                  · exact hBL_bag_sub (Finset.mem_inter.mpr ⟨hL, hbag⟩)
                  · exact hBR_bag_sub (Finset.mem_inter.mpr ⟨hR, hbag⟩)
                  · exact hS
                · intro hS
                  exact ⟨Or.inr hS, hSB_bag hS⟩
              have hL_sdiff : BL \ bag = (BL \ left.rootBag) ∪ (SL \ bag) := by
                ext u; simp only [Finset.mem_sdiff, Finset.mem_union]
                constructor
                · rintro ⟨huB, hnbag⟩
                  by_cases hr : u ∈ left.rootBag
                  · exact Or.inr ⟨hBL_tr ▸ Finset.mem_inter.mpr ⟨huB, hr⟩, hnbag⟩
                  · exact Or.inl ⟨huB, hr⟩
                · rintro (⟨huB, hnr⟩ | ⟨huS, hnbag⟩)
                  · exact ⟨huB, fun hbag ↦ hnr (hripL (Finset.mem_inter.mpr ⟨hBL_vars huB, hbag⟩))⟩
                  · exact ⟨(Finset.mem_inter.mp (hBL_tr.symm ▸ huS)).1, hnbag⟩
              have hR_sdiff : BR \ bag = (BR \ right.rootBag) ∪ (SR \ bag) := by
                ext u; simp only [Finset.mem_sdiff, Finset.mem_union]
                constructor
                · rintro ⟨huB, hnbag⟩
                  by_cases hr : u ∈ right.rootBag
                  · exact Or.inr ⟨hBR_tr ▸ Finset.mem_inter.mpr ⟨huB, hr⟩, hnbag⟩
                  · exact Or.inl ⟨huB, hr⟩
                · rintro (⟨huB, hnr⟩ | ⟨huS, hnbag⟩)
                  · exact ⟨huB, fun hbag ↦ hnr (hripR (Finset.mem_inter.mpr ⟨hBR_vars huB, hbag⟩))⟩
                  · exact ⟨(Finset.mem_inter.mp (hBR_tr.symm ▸ huS)).1, hnbag⟩
              have hdL : Disjoint (BL \ left.rootBag) (SL \ bag) := by
                rw [Finset.disjoint_left]; intro u h1 h2
                have hSL_r : SL ⊆ left.rootBag := Finset.Subset.trans hSL_sub Finset.sdiff_subset
                exact (Finset.mem_sdiff.mp h1).2 (hSL_r (Finset.mem_sdiff.mp h2).1)
              have hdR : Disjoint (BR \ right.rootBag) (SR \ bag) := by
                rw [Finset.disjoint_left]; intro u h1 h2
                have hSR_r : SR ⊆ right.rootBag := Finset.Subset.trans hSR_sub Finset.sdiff_subset
                exact (Finset.mem_sdiff.mp h1).2 (hSR_r (Finset.mem_sdiff.mp h2).1)
              have hBsub_sdiff : B_sub \ bag = (BL \ bag) ∪ (BR \ bag) := by
                ext u; simp only [B_sub, Finset.mem_sdiff, Finset.mem_union]
                exact ⟨fun ⟨h, hnb⟩ ↦ h.elim
                    (fun hlr ↦ hlr.elim (fun hl ↦ Or.inl ⟨hl, hnb⟩) (fun hr ↦ Or.inr ⟨hr, hnb⟩))
                    (fun hs ↦ (hnb (hSB_bag hs)).elim),
                  fun h ↦ h.elim (fun ⟨hl, hnb⟩ ↦ ⟨Or.inl (Or.inl hl), hnb⟩)
                    (fun ⟨hr, hnb⟩ ↦ ⟨Or.inl (Or.inr hr), hnb⟩)⟩
              have hdLR : Disjoint (BL \ bag) (BR \ bag) := by
                rw [Finset.disjoint_left]; intro u h1 h2
                have huL := hBL_vars (Finset.mem_sdiff.mp h1).1
                have huR := hBR_vars (Finset.mem_sdiff.mp h2).1
                exact (Finset.mem_sdiff.mp h1).2 (hripLR (Finset.mem_inter.mpr ⟨huL, huR⟩))
              have hcost_eq : v = setCost w (B_sub \ bag) := by
                have hcL : wL = setCost w (BL \ bag) := by
                  rw [← hmapL, hvL_eq, hL_sdiff]; unfold setCost; exact (Finset.sum_union hdL).symm
                have hcR : wR = setCost w (BR \ bag) := by
                  rw [← hmapR, hvR_eq, hR_sdiff]; unfold setCost; exact (Finset.sum_union hdR).symm
                rw [← hdp, hcL, hcR, hBsub_sdiff]
                unfold setCost; exact (Finset.sum_union hdLR).symm
              have hSb_in_BL : ∀ u ∈ left.subtreeVars, u ∈ S_bag → u ∈ BL := by
                intro u huLv huSb
                have hu_r : u ∈ left.rootBag := hripL (Finset.mem_inter.mpr ⟨huLv, hSB_bag huSb⟩)
                have hu_int : u ∈ S_bag ∩ left.rootBag := Finset.mem_inter.mpr ⟨huSb, hu_r⟩
                rw [← hSL_cons] at hu_int
                exact (Finset.mem_inter.mp (hBL_tr.symm ▸ (Finset.mem_inter.mp hu_int).1)).1
              have hSb_in_BR : ∀ u ∈ right.subtreeVars, u ∈ S_bag → u ∈ BR := by
                intro u huRv huSb
                have hu_r : u ∈ right.rootBag := hripR (Finset.mem_inter.mpr ⟨huRv, hSB_bag huSb⟩)
                have hu_int : u ∈ S_bag ∩ right.rootBag := Finset.mem_inter.mpr ⟨huSb, hu_r⟩
                rw [← hSR_cons] at hu_int
                exact (Finset.mem_inter.mp (hBR_tr.symm ▸ (Finset.mem_inter.mp hu_int).1)).1
              have hsatL' : left.sat (fun u ↦ decide (u ∈ B_sub ∪ H)) = true := by
                rw [← hsatL]
                refine left.sat_congr hvL fun u huLv ↦ ?_
                have hiff : u ∈ B_sub ↔ u ∈ BL := by
                  simp only [B_sub, Finset.mem_union]
                  refine ⟨fun h ↦ h.elim (fun hlr ↦ hlr.elim id fun huBR ↦ ?_)
                    (hSb_in_BL u huLv), fun h ↦ Or.inl (Or.inl h)⟩
                  have hbag : u ∈ bag := hripLR (Finset.mem_inter.mpr ⟨huLv, hBR_vars huBR⟩)
                  exact hSb_in_BL u huLv (hBR_bag_sub (Finset.mem_inter.mpr ⟨huBR, hbag⟩))
                simp [Finset.mem_union, hiff]
              have hsatR' : right.sat (fun u ↦ decide (u ∈ B_sub ∪ H)) = true := by
                rw [← hsatR]
                refine right.sat_congr hvR fun u huRv ↦ ?_
                have hiff : u ∈ B_sub ↔ u ∈ BR := by
                  simp only [B_sub, Finset.mem_union]
                  refine ⟨fun h ↦ h.elim (fun hlr ↦ hlr.elim (fun huBL ↦ ?_) id)
                    (hSb_in_BR u huRv), fun h ↦ Or.inl (Or.inr h)⟩
                  have hbag : u ∈ bag := hripLR (Finset.mem_inter.mpr ⟨hBL_vars huBL, huRv⟩)
                  exact hSb_in_BR u huRv (hBL_bag_sub (Finset.mem_inter.mpr ⟨huBL, hbag⟩))
                simp [Finset.mem_union, hiff]
              have hloc' : loc (fun u ↦ decide (u ∈ B_sub ∪ H)) = true := by
                rw [← hloc]
                refine hloc_cng _ _ fun u hu_bag ↦ ?_
                have hiff : u ∈ B_sub ↔ u ∈ S_bag :=
                  ⟨fun huBs ↦ hBsub_tr ▸ Finset.mem_inter.mpr ⟨huBs, hu_bag⟩,
                    fun huSb ↦ Finset.mem_union_right _ huSb⟩
                simp [Finset.mem_union, Finset.mem_inter, hu_bag, hiff]
              exact ⟨B_sub, hBsub_vars, hBsub_tr, hcost_eq,
                by simp only [TDTree.sat, hloc', hsatL', hsatR', Bool.true_and]⟩
    · simp only [hloc, ↓reduceIte, reduceCtorEq] at hdp

theorem tdSubtreeDP_complete_optimal {U : Type*} [DecidableEq U]
    (T : TDTree U) (hv : T.ValidDecomp) {w : U → ℝ} (hw : ∀ u, 0 ≤ w u)
    {H B : Finset U} (hHB : H ⊆ B)
    (hsat : T.sat (fun u ↦ decide (u ∈ B)) = true) :
    ∃ v : ℝ, tdSubtreeDP w H T ((B ∩ T.rootBag) \ H) = some v ∧
      v ≤ setCost w ((B ∩ T.subtreeVars) \ (T.rootBag ∪ H)) := by
  induction T with
  | leaf bag loc =>
    simp only [TDTree.sat] at hsat
    have hloc : loc (fun u ↦ decide (u ∈ ((B ∩ bag) \ H) ∪ (bag ∩ H))) = true := by
      rw [← hsat]
      refine hv _ _ fun u hu ↦ ?_
      have hH_B : u ∈ H → u ∈ B := fun h ↦ hHB h
      simp only [Finset.mem_union, Finset.mem_sdiff, Finset.mem_inter, hu, and_true, true_and]
      by_cases huH : u ∈ H
      · simp [huH, hH_B huH]
      · simp [huH]
    refine ⟨0, ?_, setCost_nonneg hw _⟩
    change (if loc (fun u ↦ decide (u ∈ ((B ∩ bag) \ H) ∪ (bag ∩ H))) then
      some (0 : ℝ) else none) = some 0
    exact ite_eq_left hloc
  | unary bag loc child ih =>
    rcases hv with ⟨hloc_cng, hv_c, hrip_c⟩
    simp only [TDTree.sat, Bool.and_eq_true] at hsat
    have hloc : loc (fun u ↦ decide (u ∈ ((B ∩ bag) \ H) ∪ (bag ∩ H))) = true := by
      rw [← hsat.1]
      refine hloc_cng _ _ fun u hu ↦ ?_
      have hH_B : u ∈ H → u ∈ B := fun h ↦ hHB h
      simp only [Finset.mem_union, Finset.mem_sdiff, Finset.mem_inter, hu, and_true, true_and]
      by_cases huH : u ∈ H
      · simp [huH, hH_B huH]
      · simp [huH]
    rcases ih hv_c hsat.2 with ⟨v_c, hdp_c, hle_c⟩
    let S_c := (B ∩ child.rootBag) \ H
    let S_p := (B ∩ bag) \ H
    have hSc_cand : S_c ∈ ((child.rootBag \ H).powerset).filter
        (fun X ↦ X ∩ bag = S_p ∩ child.rootBag) := by
      refine Finset.mem_filter.mpr ⟨Finset.mem_powerset.mpr
        (Finset.sdiff_subset_sdiff Finset.inter_subset_right le_rfl), ?_⟩
      ext u; simp only [S_c, S_p, Finset.mem_inter, Finset.mem_sdiff]; tauto
    have hmap_c : ((tdSubtreeDP w H child S_c).map fun x ↦ x + setCost w (S_c \ bag)) =
        some (v_c + setCost w (S_c \ bag)) := by simp [S_c, hdp_c]
    rcases minOverFinset_le_of_mem
      (f := fun X ↦ (tdSubtreeDP w H child X).map fun x ↦ x + setCost w (X \ bag))
      hSc_cand hmap_c with ⟨v, htr, hv_le⟩
    refine ⟨v, ?_, ?_⟩
    · change (if loc (fun u ↦ decide (u ∈ S_p ∪ (bag ∩ H))) then
        tdEdgeTrans w H bag child (tdSubtreeDP w H child) S_p else none) = some v
      rw [ite_eq_left hloc]
      exact htr
    have hd_part : Disjoint ((B ∩ child.subtreeVars) \ (child.rootBag ∪ H)) (S_c \ bag) := by
      rw [Finset.disjoint_left]; intro u h1 h2
      have hcr : u ∈ child.rootBag := (Finset.mem_inter.mp (Finset.mem_sdiff.mp (Finset.mem_sdiff.mp h2).1).1).2
      exact (Finset.mem_sdiff.mp h1).2 (Finset.mem_union_left _ hcr)
    have hsub_part : ((B ∩ child.subtreeVars) \ (child.rootBag ∪ H)) ∪ (S_c \ bag) ⊆
        (B ∩ (bag ∪ child.subtreeVars)) \ (bag ∪ H) := by
      refine Finset.union_subset ?_ ?_
      · intro u hu
        simp only [Finset.mem_sdiff, Finset.mem_inter, Finset.mem_union] at hu ⊢
        refine ⟨⟨hu.1.1, Or.inr hu.1.2⟩, fun hbh ↦ ?_⟩
        rcases hbh with hbag | hh
        · exact hu.2 ( Or.inl (hrip_c (Finset.mem_inter.mpr ⟨hu.1.2, hbag⟩)) )
        · exact hu.2 (Or.inr hh)
      · intro u hu
        have hcr_sub := child.rootBag_subset_subtreeVars
        simp only [S_c, Finset.mem_sdiff, Finset.mem_inter, Finset.mem_union] at hu ⊢
        exact ⟨⟨hu.1.1.1, Or.inr (hcr_sub hu.1.1.2)⟩, fun h ↦ h.elim hu.2 hu.1.2⟩
    have hsum_le : setCost w ((B ∩ child.subtreeVars) \ (child.rootBag ∪ H)) + setCost w (S_c \ bag) ≤
        setCost w ((B ∩ (bag ∪ child.subtreeVars)) \ (bag ∪ H)) := by
      have hun : setCost w ((B ∩ child.subtreeVars) \ (child.rootBag ∪ H)) + setCost w (S_c \ bag) =
          setCost w (((B ∩ child.subtreeVars) \ (child.rootBag ∪ H)) ∪ (S_c \ bag)) := by
        unfold setCost; exact (Finset.sum_union hd_part).symm
      rw [hun]; exact setCost_mono hw hsub_part
    simp only [TDTree.subtreeVars, TDTree.rootBag]
    linarith
  | join bag loc left right ihL ihR =>
    rcases hv with ⟨hloc_cng, hvL, hvR, hripL, hripR, hripLR⟩
    simp only [TDTree.sat, Bool.and_eq_true] at hsat
    have hloc : loc (fun u ↦ decide (u ∈ ((B ∩ bag) \ H) ∪ (bag ∩ H))) = true := by
      rw [← hsat.1.1]
      refine hloc_cng _ _ fun u hu ↦ ?_
      have hH_B : u ∈ H → u ∈ B := fun h ↦ hHB h
      simp only [Finset.mem_union, Finset.mem_sdiff, Finset.mem_inter, hu, and_true, true_and]
      by_cases huH : u ∈ H
      · simp [huH, hH_B huH]
      · simp [huH]
    rcases ihL hvL hsat.1.2 with ⟨vL, hdpL, hleL⟩
    rcases ihR hvR hsat.2 with ⟨vR, hdpR, hleR⟩
    let SL := (B ∩ left.rootBag) \ H
    let SR := (B ∩ right.rootBag) \ H
    let S_p := (B ∩ bag) \ H
    have hSL_cand : SL ∈ ((left.rootBag \ H).powerset).filter
        (fun X ↦ X ∩ bag = S_p ∩ left.rootBag) := by
      refine Finset.mem_filter.mpr ⟨Finset.mem_powerset.mpr
        (Finset.sdiff_subset_sdiff Finset.inter_subset_right le_rfl), ?_⟩
      ext u; simp only [SL, S_p, Finset.mem_inter, Finset.mem_sdiff]; tauto
    have hSR_cand : SR ∈ ((right.rootBag \ H).powerset).filter
        (fun X ↦ X ∩ bag = S_p ∩ right.rootBag) := by
      refine Finset.mem_filter.mpr ⟨Finset.mem_powerset.mpr
        (Finset.sdiff_subset_sdiff Finset.inter_subset_right le_rfl), ?_⟩
      ext u; simp only [SR, S_p, Finset.mem_inter, Finset.mem_sdiff]; tauto
    rcases minOverFinset_le_of_mem
      (f := fun X ↦ (tdSubtreeDP w H left X).map fun x ↦ x + setCost w (X \ bag)) hSL_cand
      (show ((tdSubtreeDP w H left SL).map fun x ↦ x + setCost w (SL \ bag)) =
        some (vL + setCost w (SL \ bag)) by simp [SL, hdpL]) with ⟨wL, htrL, hwL_le⟩
    rcases minOverFinset_le_of_mem
      (f := fun X ↦ (tdSubtreeDP w H right X).map fun x ↦ x + setCost w (X \ bag)) hSR_cand
      (show ((tdSubtreeDP w H right SR).map fun x ↦ x + setCost w (SR \ bag)) =
        some (vR + setCost w (SR \ bag)) by simp [SR, hdpR]) with ⟨wR, htrR, hwR_le⟩
    refine ⟨wL + wR, ?_, ?_⟩
    · change (if loc (fun u ↦ decide (u ∈ S_p ∪ (bag ∩ H))) then
        match tdEdgeTrans w H bag left (tdSubtreeDP w H left) S_p,
              tdEdgeTrans w H bag right (tdSubtreeDP w H right) S_p with
        | some x, some y => some (x + y)
        | _, _ => none
      else none) = some (wL + wR)
      rw [ite_eq_left hloc]
      change tdEdgeTrans w H bag left (tdSubtreeDP w H left) S_p = some wL at htrL
      change tdEdgeTrans w H bag right (tdSubtreeDP w H right) S_p = some wR at htrR
      rw [htrL, htrR]
    have hdL : Disjoint ((B ∩ left.subtreeVars) \ (left.rootBag ∪ H)) (SL \ bag) := by
      rw [Finset.disjoint_left]; intro u h1 h2
      have hr : u ∈ left.rootBag := (Finset.mem_inter.mp (Finset.mem_sdiff.mp (Finset.mem_sdiff.mp h2).1).1).2
      exact (Finset.mem_sdiff.mp h1).2 (Finset.mem_union_left _ hr)
    have hsubL : ((B ∩ left.subtreeVars) \ (left.rootBag ∪ H)) ∪ (SL \ bag) ⊆
        (B ∩ left.subtreeVars) \ (bag ∪ H) := by
      refine Finset.union_subset ?_ ?_
      · intro u hu; simp only [Finset.mem_sdiff, Finset.mem_inter, Finset.mem_union] at hu ⊢
        exact ⟨hu.1, fun h ↦ h.elim (fun hb ↦ hu.2 (Or.inl (hripL (Finset.mem_inter.mpr ⟨hu.1.2, hb⟩))))
          (fun hh ↦ hu.2 (Or.inr hh))⟩
      · intro u hu; have hr_sub := left.rootBag_subset_subtreeVars
        simp only [SL, Finset.mem_sdiff, Finset.mem_inter, Finset.mem_union] at hu ⊢
        exact ⟨⟨hu.1.1.1, hr_sub hu.1.1.2⟩, fun h ↦ h.elim hu.2 hu.1.2⟩
    have hboundL : wL ≤ setCost w ((B ∩ left.subtreeVars) \ (bag ∪ H)) := by
      have hun : setCost w ((B ∩ left.subtreeVars) \ (left.rootBag ∪ H)) + setCost w (SL \ bag) =
          setCost w (((B ∩ left.subtreeVars) \ (left.rootBag ∪ H)) ∪ (SL \ bag)) := by
        unfold setCost; exact (Finset.sum_union hdL).symm
      linarith [setCost_mono hw hsubL]
    have hdR : Disjoint ((B ∩ right.subtreeVars) \ (right.rootBag ∪ H)) (SR \ bag) := by
      rw [Finset.disjoint_left]; intro u h1 h2
      have hr : u ∈ right.rootBag := (Finset.mem_inter.mp (Finset.mem_sdiff.mp (Finset.mem_sdiff.mp h2).1).1).2
      exact (Finset.mem_sdiff.mp h1).2 (Finset.mem_union_left _ hr)
    have hsubR : ((B ∩ right.subtreeVars) \ (right.rootBag ∪ H)) ∪ (SR \ bag) ⊆
        (B ∩ right.subtreeVars) \ (bag ∪ H) := by
      refine Finset.union_subset ?_ ?_
      · intro u hu; simp only [Finset.mem_sdiff, Finset.mem_inter, Finset.mem_union] at hu ⊢
        exact ⟨hu.1, fun h ↦ h.elim (fun hb ↦ hu.2 (Or.inl (hripR (Finset.mem_inter.mpr ⟨hu.1.2, hb⟩))))
          (fun hh ↦ hu.2 (Or.inr hh))⟩
      · intro u hu; have hr_sub := right.rootBag_subset_subtreeVars
        simp only [SR, Finset.mem_sdiff, Finset.mem_inter, Finset.mem_union] at hu ⊢
        exact ⟨⟨hu.1.1.1, hr_sub hu.1.1.2⟩, fun h ↦ h.elim hu.2 hu.1.2⟩
    have hboundR : wR ≤ setCost w ((B ∩ right.subtreeVars) \ (bag ∪ H)) := by
      have hun : setCost w ((B ∩ right.subtreeVars) \ (right.rootBag ∪ H)) + setCost w (SR \ bag) =
          setCost w (((B ∩ right.subtreeVars) \ (right.rootBag ∪ H)) ∪ (SR \ bag)) := by
        unfold setCost; exact (Finset.sum_union hdR).symm
      linarith [setCost_mono hw hsubR]
    have hdLR_top : Disjoint ((B ∩ left.subtreeVars) \ (bag ∪ H))
        ((B ∩ right.subtreeVars) \ (bag ∪ H)) := by
      rw [Finset.disjoint_left]; intro u h1 h2
      simp only [Finset.mem_sdiff, Finset.mem_inter, Finset.mem_union] at h1 h2
      exact h1.2 (Or.inl (hripLR (Finset.mem_inter.mpr ⟨h1.1.2, h2.1.2⟩)))
    have hsubLR_top : ((B ∩ left.subtreeVars) \ (bag ∪ H)) ∪
        ((B ∩ right.subtreeVars) \ (bag ∪ H)) ⊆
          (B ∩ (bag ∪ left.subtreeVars ∪ right.subtreeVars)) \ (bag ∪ H) := by
      refine Finset.union_subset ?_ ?_
      · intro u hu; simp only [Finset.mem_sdiff, Finset.mem_inter, Finset.mem_union] at hu ⊢
        exact ⟨⟨hu.1.1, Or.inl (Or.inr hu.1.2)⟩, hu.2⟩
      · intro u hu; simp only [Finset.mem_sdiff, Finset.mem_inter, Finset.mem_union] at hu ⊢
        exact ⟨⟨hu.1.1, Or.inr hu.1.2⟩, hu.2⟩
    have hsumLR : setCost w ((B ∩ left.subtreeVars) \ (bag ∪ H)) +
        setCost w ((B ∩ right.subtreeVars) \ (bag ∪ H)) ≤
          setCost w ((B ∩ (bag ∪ left.subtreeVars ∪ right.subtreeVars)) \ (bag ∪ H)) := by
      have hun : setCost w ((B ∩ left.subtreeVars) \ (bag ∪ H)) +
          setCost w ((B ∩ right.subtreeVars) \ (bag ∪ H)) =
            setCost w (((B ∩ left.subtreeVars) \ (bag ∪ H)) ∪
              ((B ∩ right.subtreeVars) \ (bag ∪ H))) := by
        unfold setCost; exact (Finset.sum_union hdLR_top).symm
      rw [hun]; exact setCost_mono hw hsubLR_top
    simp only [TDTree.subtreeVars, TDTree.rootBag]
    linarith

/-- Theorem 4B(2b) Width-Bounded Tree-Decomposition Tropical DP Extraction
(Vol. I §2.2 Theorem 4B(2) & Vol. III §D.7(2)):
For any valid running-intersection tree decomposition `T` of width `≤ t` (`w ≥ 0`):
1. Forced inclusion `x_u = 1` (`u ∈ H`) restricts each node's DP state table `(rootBag \ H).powerset`
   to cardinality `≤ 2^(t + 1)` without increasing treewidth;
2. `T.extractForcedMinVal w H` extracts the exact minimum support cost `min_{B ⊇ H, T.sat B} setCost w B`
   (or `none` iff no `B ⊇ H` satisfies `T`). -/
theorem thm4B_2_tree_decomp_tropical_extraction {U : Type*} [DecidableEq U]
    (T : TDTree U) (hv : T.ValidDecomp) {t : ℕ} (hw_t : T.WidthBound t)
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) (H : Finset U) :
    ((T.rootBag \ H).powerset).card ≤ 2 ^ (t + 1) ∧
    (∀ optCost : ℝ, T.extractForcedMinVal w H = some optCost →
      (∃ A_star : Finset U, H ⊆ A_star ∧
        T.sat (fun u ↦ decide (u ∈ A_star)) = true ∧ optCost = setCost w A_star) ∧
      ∀ B : Finset U, H ⊆ B → T.sat (fun u ↦ decide (u ∈ B)) = true →
        optCost ≤ setCost w B) ∧
    (T.extractForcedMinVal w H = none →
      ∀ B : Finset U, H ⊆ B → T.sat (fun u ↦ decide (u ∈ B)) = false) := by
  have hbag_le : T.rootBag.card ≤ t + 1 := by
    cases T <;> simp only [TDTree.WidthBound, TDTree.rootBag] at hw_t ⊢
    · exact hw_t
    · exact hw_t.1
    · exact hw_t.1
  have hstate_bound : ((T.rootBag \ H).powerset).card ≤ 2 ^ (t + 1) := by
    rw [Finset.card_powerset]
    exact Nat.pow_le_pow_right (by norm_num)
      (le_trans (Finset.card_le_card Finset.sdiff_subset) hbag_le)
  refine ⟨hstate_bound, ?_, ?_⟩
  · intro optCost hex
    rcases minOverFinset_eq_some_witness hex with ⟨S_root, hSr_pow, hmap⟩
    have hSr_sub : S_root ⊆ T.rootBag \ H := Finset.mem_powerset.mp hSr_pow
    cases hdp : tdSubtreeDP w H T S_root with
    | none => rw [hdp] at hmap; simp at hmap
    | some v_root =>
      rw [hdp] at hmap; simp only [Option.map_some, Option.some.injEq] at hmap
      rcases tdSubtreeDP_sound T hv w H hSr_sub hdp with ⟨B_sub, hBs_sub, hBs_tr, hv_eq, hsat_s⟩
      refine ⟨⟨B_sub ∪ H, Finset.subset_union_right, hsat_s, ?_⟩, fun B hHB hsatB ↦ ?_⟩
      · have hd1 : Disjoint (B_sub \ T.rootBag) S_root := by
          rw [Finset.disjoint_left]; intro u h1 h2
          exact (Finset.mem_sdiff.mp h1).2 ((Finset.Subset.trans hSr_sub Finset.sdiff_subset) h2)
        have hu1 : (B_sub \ T.rootBag) ∪ S_root = B_sub := by
          rw [← hBs_tr]; exact Finset.sdiff_union_inter B_sub T.rootBag
        have hd2 : Disjoint B_sub H := by
          rw [Finset.disjoint_left]; intro u h1 h2
          exact (Finset.mem_sdiff.mp (hBs_sub h1)).2 h2
        rw [← hmap, hv_eq]
        unfold setCost
        rw [← Finset.sum_union hd1, hu1, ← Finset.sum_union hd2]
      · rcases tdSubtreeDP_complete_optimal T hv hw hHB hsatB with ⟨v', hdp', hle'⟩
        let S_B := (B ∩ T.rootBag) \ H
        have hSB_pow : S_B ∈ (T.rootBag \ H).powerset := Finset.mem_powerset.mpr
          (Finset.sdiff_subset_sdiff Finset.inter_subset_right le_rfl)
        have hmap' : ((tdSubtreeDP w H T S_B).map fun x ↦ x + setCost w S_B + setCost w H) =
            some (v' + setCost w S_B + setCost w H) := by simp [S_B, hdp']
        rcases minOverFinset_le_of_mem
          (f := fun X ↦ (tdSubtreeDP w H T X).map fun x ↦ x + setCost w X + setCost w H)
          hSB_pow hmap' with ⟨opt', hex', hopt_le⟩
        change T.extractForcedMinVal w H = some opt' at hex'
        rw [hex] at hex'
        have hopt_eq : optCost = opt' := Option.some.inj hex'
        rw [hopt_eq]
        have hd_a : Disjoint ((B ∩ T.subtreeVars) \ (T.rootBag ∪ H)) S_B := by
          rw [Finset.disjoint_left]; intro u h1 h2
          have hr : u ∈ T.rootBag := (Finset.mem_inter.mp (Finset.mem_sdiff.mp h2).1).2
          exact (Finset.mem_sdiff.mp h1).2 (Finset.mem_union_left _ hr)
        have hd_b : Disjoint (((B ∩ T.subtreeVars) \ (T.rootBag ∪ H)) ∪ S_B) H := by
          rw [Finset.disjoint_left]; intro u h1 h2
          rcases Finset.mem_union.mp h1 with h1a | h1b
          · exact (Finset.mem_sdiff.mp h1a).2 (Finset.mem_union_right _ h2)
          · exact (Finset.mem_sdiff.mp h1b).2 h2
        have hsub_all : (((B ∩ T.subtreeVars) \ (T.rootBag ∪ H)) ∪ S_B) ∪ H ⊆ B := by
          refine Finset.union_subset (Finset.union_subset ?_ ?_) hHB
          · exact Finset.Subset.trans Finset.sdiff_subset Finset.inter_subset_left
          · exact Finset.Subset.trans Finset.sdiff_subset Finset.inter_subset_left
        have hsum_all : setCost w ((B ∩ T.subtreeVars) \ (T.rootBag ∪ H)) +
            setCost w S_B + setCost w H ≤ setCost w B := by
          have hun : setCost w ((B ∩ T.subtreeVars) \ (T.rootBag ∪ H)) +
              setCost w S_B + setCost w H =
                setCost w ((((B ∩ T.subtreeVars) \ (T.rootBag ∪ H)) ∪ S_B) ∪ H) := by
            unfold setCost
            rw [← Finset.sum_union hd_a, ← Finset.sum_union hd_b]
          rw [hun]; exact setCost_mono hw hsub_all
        linarith
  · intro hnone B hHB
    by_contra htrue
    have hsatB : T.sat (fun u ↦ decide (u ∈ B)) = true := Bool.eq_true_of_not_eq_false htrue
    rcases tdSubtreeDP_complete_optimal T hv hw hHB hsatB with ⟨v', hdp', _⟩
    let S_B := (B ∩ T.rootBag) \ H
    have hSB_pow : S_B ∈ (T.rootBag \ H).powerset := Finset.mem_powerset.mpr
      (Finset.sdiff_subset_sdiff Finset.inter_subset_right le_rfl)
    have hmap' : ((tdSubtreeDP w H T S_B).map fun x ↦ x + setCost w S_B + setCost w H) =
        some (v' + setCost w S_B + setCost w H) := by simp [S_B, hdp']
    rcases minOverFinset_le_of_mem
      (f := fun X ↦ (tdSubtreeDP w H T X).map fun x ↦ x + setCost w X + setCost w H)
      hSB_pow hmap' with ⟨opt', hex', _⟩
    change T.extractForcedMinVal w H = some opt' at hex'
    rw [hnone] at hex'
    simp at hex'

/-- A materialized assignment row, with winning child assignment pointers. -/
structure TDTableCell (U : Type*) where
  value : Option ℝ
  leftAssignment : Option (Finset U)
  rightAssignment : Option (Finset U)

def tdTableLookup {U : Type*} [DecidableEq U] {A : Type*}
    (key : Finset U) : List (Finset U × A) → Option A
  | [] => none
  | (k, v) :: rest => if key = k then some v else tdTableLookup key rest

theorem tdTableLookup_map {U : Type*} [DecidableEq U] {A : Type*}
    (keys : List (Finset U)) (f : Finset U → A) {key : Finset U} (hk : key ∈ keys) :
    tdTableLookup key (keys.map fun k ↦ (k, f k)) = some (f key) := by
  induction keys with
  | nil => simp at hk
  | cons k rest ih =>
    by_cases heq : key = k
    · simp [tdTableLookup, heq]
    · simp only [List.mem_cons] at hk
      simpa [tdTableLookup, heq] using ih (hk.resolve_left heq)

def tdTableValue {U : Type*} [DecidableEq U]
    (table : List (Finset U × TDTableCell U)) (key : Finset U) : Option ℝ :=
  (tdTableLookup key table).bind TDTableCell.value

theorem minOverFinset_congr {A : Type*} (S : Finset A) (f g : A → Option ℝ)
    (hfg : ∀ a ∈ S, f a = g a) : minOverFinset S f = minOverFinset S g := by
  cases hf : minOverFinset S f with
  | none =>
    cases hg : minOverFinset S g with
    | none => rfl
    | some v =>
      obtain ⟨a, ha, hga⟩ := minOverFinset_eq_some_witness hg
      obtain ⟨u, hu, _⟩ := minOverFinset_le_of_mem ha ((hfg a ha).trans hga)
      rw [hf] at hu
      contradiction
  | some v =>
    obtain ⟨a, ha, hfa⟩ := minOverFinset_eq_some_witness hf
    obtain ⟨u, hu, huv⟩ := minOverFinset_le_of_mem ha ((hfg a ha).symm.trans hfa)
    obtain ⟨b, hb, hgb⟩ := minOverFinset_eq_some_witness hu
    obtain ⟨v', hv', hvu⟩ := minOverFinset_le_of_mem hb ((hfg b hb).trans hgb)
    rw [hf, Option.some.injEq] at hv'
    subst v'
    have heq : v = u := le_antisymm hvu huv
    simpa [heq] using hu.symm

/-- Evaluate each forgotten-cost transition once per child assignment, before
enumerating parent assignments. Parent rows only compare these stored scores. -/
noncomputable def scoreTDEdgeTable {U : Type*} [DecidableEq U]
    (w : U → ℝ) (H bag : Finset U) (child : TDTree U)
    (table : List (Finset U × TDTableCell U)) : List (Finset U × Option ℝ) :=
  ((child.rootBag \ H).powerset).toList.map fun C ↦
    (C, (tdTableValue table C).map fun v ↦ v + setCost w (C \ bag))

def tdScoredValue {U : Type*} [DecidableEq U]
    (scores : List (Finset U × Option ℝ)) (C : Finset U) : Option ℝ :=
  (tdTableLookup C scores).join

theorem scoreTDEdgeTable_value {U : Type*} [DecidableEq U]
    (w : U → ℝ) (H bag : Finset U) (child : TDTree U)
    (table : List (Finset U × TDTableCell U)) {C : Finset U} (hC : C ⊆ child.rootBag \ H) :
    tdScoredValue (scoreTDEdgeTable w H bag child table) C =
      (tdTableValue table C).map (fun v ↦ v + setCost w (C \ bag)) := by
  unfold tdScoredValue scoreTDEdgeTable
  rw [tdTableLookup_map _ _ (by simpa using Finset.mem_powerset.mpr hC)]
  rfl

/-- Select a winning child assignment by reading materialized edge scores. -/
noncomputable def selectScoredTDEdge {U : Type*} [DecidableEq U]
    (H parentBag : Finset U) (child : TDTree U)
    (scores : List (Finset U × Option ℝ)) (S : Finset U) :
    Option ℝ × Option (Finset U) := by
  classical
  let candidates := ((child.rootBag \ H).powerset).filter fun C ↦
    C ∩ parentBag = S ∩ child.rootBag
  let f := tdScoredValue scores
  exact match hv : minOverFinset candidates f with
    | none => (none, none)
    | some v => (some v, some (Classical.choose (minOverFinset_eq_some_witness hv)))

theorem selectScoredTDEdge_value {U : Type*} [DecidableEq U]
    (H bag : Finset U) (child : TDTree U) (scores : List (Finset U × Option ℝ)) (S : Finset U) :
    (selectScoredTDEdge H bag child scores S).1 =
      minOverFinset (((child.rootBag \ H).powerset).filter fun C ↦ C ∩ bag = S ∩ child.rootBag)
        (tdScoredValue scores) := by
  unfold selectScoredTDEdge
  dsimp only
  split
  · rename_i heq
    exact heq.symm
  · rename_i v heq
    exact heq.symm

theorem selectScoredTDEdge_winning_pointer {U : Type*} [DecidableEq U]
    (H bag : Finset U) (child : TDTree U) (scores : List (Finset U × Option ℝ)) (S : Finset U) {v : ℝ}
    (hv : (selectScoredTDEdge H bag child scores S).1 = some v) :
    ∃ C ⊆ child.rootBag \ H,
      C ∩ bag = S ∩ child.rootBag ∧
      (selectScoredTDEdge H bag child scores S).2 = some C ∧ tdScoredValue scores C = some v := by
  classical
  unfold selectScoredTDEdge at hv ⊢
  dsimp only at hv ⊢
  split at hv
  · contradiction
  · rename_i u hu
    dsimp only
    have huv : u = v := Option.some.inj hv
    subst v
    let C := Classical.choose (minOverFinset_eq_some_witness hu)
    have hc := Classical.choose_spec (minOverFinset_eq_some_witness hu)
    exact ⟨C, Finset.mem_powerset.mp (Finset.mem_filter.mp hc.1).1,
      (Finset.mem_filter.mp hc.1).2, rfl, hc.2⟩

/-- Logical edge interface; `tabulateTDTree` hoists its score table outside the
parent-assignment loop and uses the same selector. -/
noncomputable def tabulatedTDEdge {U : Type*} [DecidableEq U]
    (w : U → ℝ) (H bag : Finset U) (child : TDTree U)
    (table : List (Finset U × TDTableCell U)) (S : Finset U) : Option ℝ × Option (Finset U) :=
  selectScoredTDEdge H bag child (scoreTDEdgeTable w H bag child table) S

theorem tabulatedTDEdge_value {U : Type*} [DecidableEq U]
    (w : U → ℝ) (H bag : Finset U) (child : TDTree U)
    (table : List (Finset U × TDTableCell U)) (S : Finset U) :
    (tabulatedTDEdge w H bag child table S).1 = tdEdgeTrans w H bag child (tdTableValue table) S := by
  unfold tabulatedTDEdge
  rw [selectScoredTDEdge_value]
  apply minOverFinset_congr
  intro C hC
  exact scoreTDEdgeTable_value w H bag child table (Finset.mem_powerset.mp (Finset.mem_filter.mp hC).1)

theorem tabulatedTDEdge_winning_pointer {U : Type*} [DecidableEq U]
    (w : U → ℝ) (H bag : Finset U) (child : TDTree U)
    (table : List (Finset U × TDTableCell U)) (S : Finset U) {v : ℝ}
    (hv : (tabulatedTDEdge w H bag child table S).1 = some v) :
    ∃ C ⊆ child.rootBag \ H, C ∩ bag = S ∩ child.rootBag ∧
      (tabulatedTDEdge w H bag child table S).2 = some C ∧
      (tdTableValue table C).map (fun u ↦ u + setCost w (C \ bag)) = some v := by
  obtain ⟨C, hC, hcons, hptr, hval⟩ := selectScoredTDEdge_winning_pointer H bag child
    (scoreTDEdgeTable w H bag child table) S hv
  rw [scoreTDEdgeTable_value w H bag child table hC] at hval
  exact ⟨C, hC, hcons, hptr, hval⟩

/-- One child result per tree node. Tables are materialized lists, rather than
functions that recursively rerun child dynamic programs on every parent row. -/
inductive TabulatedTDResult (U : Type*) where
  | leaf (table : List (Finset U × TDTableCell U))
  | unary (table : List (Finset U × TDTableCell U)) (child : TabulatedTDResult U)
  | join (table : List (Finset U × TDTableCell U)) (left right : TabulatedTDResult U)

def TabulatedTDResult.table {U : Type*} : TabulatedTDResult U → List (Finset U × TDTableCell U)
  | .leaf t => t
  | .unary t _ => t
  | .join t _ _ => t

noncomputable def tabulateTDTree {U : Type*} [DecidableEq U] (w : U → ℝ) (H : Finset U) :
    TDTree U → TabulatedTDResult U
  | .leaf bag loc => .leaf (((bag \ H).powerset).toList.map fun S ↦
      (S, ⟨if loc (fun u ↦ decide (u ∈ S ∪ (bag ∩ H))) then some 0 else none, none, none⟩))
  | .unary bag loc child =>
      let c := tabulateTDTree w H child
      let scores := scoreTDEdgeTable w H bag child c.table
      .unary (((bag \ H).powerset).toList.map fun S ↦
        let edge := selectScoredTDEdge H bag child scores S
        (S, if loc (fun u ↦ decide (u ∈ S ∪ (bag ∩ H))) then
          ⟨edge.1, edge.2, none⟩ else ⟨none, none, none⟩)) c
  | .join bag loc left right =>
      let l := tabulateTDTree w H left
      let r := tabulateTDTree w H right
      let scoresL := scoreTDEdgeTable w H bag left l.table
      let scoresR := scoreTDEdgeTable w H bag right r.table
      .join (((bag \ H).powerset).toList.map fun S ↦
        let eL := selectScoredTDEdge H bag left scoresL S
        let eR := selectScoredTDEdge H bag right scoresR S
        (S, if loc (fun u ↦ decide (u ∈ S ∪ (bag ∩ H))) then
          ⟨eL.1.bind (fun vL ↦ eR.1.map (vL + ·)), eL.2, eR.2⟩ else ⟨none, none, none⟩)) l r

theorem tabulateTDTree_value_eq {U : Type*} [DecidableEq U]
    (w : U → ℝ) (H : Finset U) (T : TDTree U) :
    ∀ S ⊆ T.rootBag \ H, tdTableValue (tabulateTDTree w H T).table S = tdSubtreeDP w H T S := by
  have edge_congr (bag : Finset U) (child : TDTree U)
      (table : List (Finset U × TDTableCell U))
      (h : ∀ C ⊆ child.rootBag \ H, tdTableValue table C = tdSubtreeDP w H child C) (S : Finset U) :
      (tabulatedTDEdge w H bag child table S).1 = tdEdgeTrans w H bag child (tdSubtreeDP w H child) S := by
    rw [tabulatedTDEdge_value]
    apply minOverFinset_congr
    intro C hC
    rw [h C (Finset.mem_powerset.mp (Finset.mem_filter.mp hC).1)]
  induction T with
  | leaf bag loc =>
    intro S hS
    change S ⊆ bag \ H at hS
    have hr := tdTableLookup_map ((bag \ H).powerset.toList)
      (fun C ↦ (⟨if loc (fun u ↦ decide (u ∈ C ∪ (bag ∩ H))) then some 0 else none,
        none, none⟩ : TDTableCell U)) (by simpa using Finset.mem_powerset.mpr hS)
    simpa [tabulateTDTree, TabulatedTDResult.table, tdTableValue, tdSubtreeDP] using
      congrArg (fun c : Option (TDTableCell U) ↦ c.bind TDTableCell.value) hr
  | unary bag loc child ih =>
    intro S hS
    change S ⊆ bag \ H at hS
    simp only [tabulateTDTree, TabulatedTDResult.table, tdTableValue]
    rw [tdTableLookup_map _ _ (by simpa using Finset.mem_powerset.mpr hS)]
    simp only [Option.bind_some, tdSubtreeDP]
    split_ifs
    · change (tabulatedTDEdge w H bag child (tabulateTDTree w H child).table S).1 = _
      exact edge_congr bag child _ ih S
    · rfl
  | join bag loc left right ihL ihR =>
    intro S hS
    change S ⊆ bag \ H at hS
    simp only [tabulateTDTree, TabulatedTDResult.table, tdTableValue]
    rw [tdTableLookup_map _ _ (by simpa using Finset.mem_powerset.mpr hS)]
    simp only [Option.bind_some, tdSubtreeDP]
    split_ifs
    · change (tabulatedTDEdge w H bag left (tabulateTDTree w H left).table S).1.bind
        (fun vL ↦ (tabulatedTDEdge w H bag right (tabulateTDTree w H right).table S).1.map (vL + ·)) = _
      rw [edge_congr bag left _ ihL S, edge_congr bag right _ ihR S]
      cases tdEdgeTrans w H bag left (tdSubtreeDP w H left) S <;>
        cases tdEdgeTrans w H bag right (tdSubtreeDP w H right) S <;> rfl
    · rfl

/-- Top-down pointer traceback visits each child once and emits explicit support. -/
def TabulatedTDResult.trace {U : Type*} [DecidableEq U] :
    TabulatedTDResult U → Finset U → Finset U
  | .leaf _, S => S
  | .unary t child, S => match tdTableLookup S t with
      | some c => match c.leftAssignment with
          | some C => S ∪ child.trace C
          | none => S
      | none => S
  | .join t left right, S => match tdTableLookup S t with
      | some c => S ∪ (c.leftAssignment.map left.trace).getD ∅ ∪
          (c.rightAssignment.map right.trace).getD ∅
      | none => S

/-- Accumulator traceback appends each chosen bag once. Shared list tails avoid
repeatedly unioning or copying growing subtree supports; deduplicate only once. -/
noncomputable def TabulatedTDResult.traceInto {U : Type*} [DecidableEq U] :
    TabulatedTDResult U → Finset U → List U → List U
  | .leaf _, S, acc => S.toList ++ acc
  | .unary table child, S, acc =>
      let acc' := S.toList ++ acc
      match tdTableLookup S table with
      | none => acc'
      | some c => match c.leftAssignment with
          | none => acc'
          | some C => child.traceInto C acc'
  | .join table left right, S, acc =>
      let acc' := S.toList ++ acc
      match tdTableLookup S table with
      | none => acc'
      | some c =>
          let afterLeft := match c.leftAssignment with
            | none => acc'
            | some C => left.traceInto C acc'
          match c.rightAssignment with
          | none => afterLeft
          | some C => right.traceInto C afterLeft

theorem TabulatedTDResult.traceInto_spec {U : Type*} [DecidableEq U]
    (result : TabulatedTDResult U) (S : Finset U) (acc : List U) :
    (result.traceInto S acc).toFinset = result.trace S ∪ acc.toFinset := by
  induction result generalizing S acc with
  | leaf table => simp [traceInto, trace]
  | unary table child ih =>
    cases hc : tdTableLookup S table with
    | none => simp [traceInto, trace, hc]
    | some c =>
      cases hp : c.leftAssignment <;>
        simp [traceInto, trace, hc, hp, ih, Finset.union_assoc, Finset.union_comm,
          Finset.union_left_comm]
  | join table left right ihL ihR =>
    cases hc : tdTableLookup S table with
    | none => simp [traceInto, trace, hc]
    | some c =>
      cases hpL : c.leftAssignment <;> cases hpR : c.rightAssignment <;>
        simp [traceInto, trace, hc, hpL, hpR, ihL, ihR, Finset.union_assoc,
          Finset.union_comm, Finset.union_left_comm]

def TDTree.nodeCount {U : Type*} : TDTree U → ℕ
  | .leaf _ _ => 1
  | .unary _ _ c => 1 + c.nodeCount
  | .join _ _ l r => 1 + l.nodeCount + r.nodeCount

def TabulatedTDResult.nodeCount {U : Type*} : TabulatedTDResult U → ℕ
  | .leaf _ => 1
  | .unary _ c => 1 + c.nodeCount
  | .join _ l r => 1 + l.nodeCount + r.nodeCount

def TabulatedTDResult.traceVisits {U : Type*} [DecidableEq U] : TabulatedTDResult U → Finset U → ℕ
  | .leaf _, _ => 1
  | .unary table child, S => match tdTableLookup S table with
      | none => 1
      | some c => 1 + (c.leftAssignment.map child.traceVisits).getD 0
  | .join table left right, S => match tdTableLookup S table with
      | none => 1
      | some c => 1 + (c.leftAssignment.map left.traceVisits).getD 0 +
          (c.rightAssignment.map right.traceVisits).getD 0

theorem TabulatedTDResult.traceVisits_le {U : Type*} [DecidableEq U]
    (result : TabulatedTDResult U) (S : Finset U) : result.traceVisits S ≤ result.nodeCount := by
  induction result generalizing S with
  | leaf table => exact le_rfl
  | unary table child ih =>
    cases hc : tdTableLookup S table with
    | none => simp [traceVisits, nodeCount, hc]
    | some c =>
      cases hp : c.leftAssignment with
      | none => simp [traceVisits, nodeCount, hc, hp]
      | some C => simpa [traceVisits, nodeCount, hc, hp] using Nat.add_le_add_left (ih C) 1
  | join table left right ihL ihR =>
    cases hc : tdTableLookup S table with
    | none => simp only [traceVisits, nodeCount, hc]; omega
    | some c =>
      have hl : (c.leftAssignment.map left.traceVisits).getD 0 ≤ left.nodeCount := by
        cases c.leftAssignment with
        | none => exact Nat.zero_le _
        | some C => exact ihL C
      have hr : (c.rightAssignment.map right.traceVisits).getD 0 ≤ right.nodeCount := by
        cases c.rightAssignment with
        | none => exact Nat.zero_le _
        | some C => exact ihR C
      simp only [traceVisits, hc, nodeCount]
      omega

theorem tabulateTDTree_nodeCount {U : Type*} [DecidableEq U]
    (w : U → ℝ) (H : Finset U) (T : TDTree U) :
    (tabulateTDTree w H T).nodeCount = T.nodeCount := by
  induction T <;> simp_all [tabulateTDTree, TabulatedTDResult.nodeCount, TDTree.nodeCount]

theorem tabulatedTDEdge_eq_subtreeDP {U : Type*} [DecidableEq U]
    (w : U → ℝ) (H bag : Finset U) (child : TDTree U) (S : Finset U) :
    (tabulatedTDEdge w H bag child (tabulateTDTree w H child).table S).1 =
      tdEdgeTrans w H bag child (tdSubtreeDP w H child) S := by
  rw [tabulatedTDEdge_value]
  apply minOverFinset_congr
  intro C hC
  rw [tabulateTDTree_value_eq w H child C (Finset.mem_powerset.mp (Finset.mem_filter.mp hC).1)]

/-- Running intersection is exactly what makes a selected child support agree
with the parent assignment and makes its forgotten cost additive. -/
theorem td_child_support_glue {U : Type*} [DecidableEq U] (w : U → ℝ)
    (bag S childBag vars B C : Finset U)
    (hS : S ⊆ bag) (hC : C ⊆ childBag) (hB : B ⊆ vars)
    (hrip : vars ∩ bag ⊆ childBag) (htrace : B ∩ childBag = C)
    (hcons : C ∩ bag = S ∩ childBag) :
    B ∩ bag ⊆ S ∧ (∀ u ∈ vars, u ∈ S → u ∈ B) ∧
      setCost w (B \ bag) = setCost w (B \ childBag) + setCost w (C \ bag) := by
  have hb : B ∩ bag ⊆ S := by
    intro u hu
    have hc : u ∈ childBag := hrip (Finset.mem_inter.mpr ⟨hB (Finset.mem_inter.mp hu).1,
      (Finset.mem_inter.mp hu).2⟩)
    have hm : u ∈ C ∩ bag := Finset.mem_inter.mpr
      ⟨htrace ▸ Finset.mem_inter.mpr ⟨(Finset.mem_inter.mp hu).1, hc⟩, (Finset.mem_inter.mp hu).2⟩
    exact (Finset.mem_inter.mp (hcons ▸ hm)).1
  refine ⟨hb, ?_, ?_⟩
  · intro u hu hs
    have hc : u ∈ childBag := hrip (Finset.mem_inter.mpr ⟨hu, hS hs⟩)
    have hm : u ∈ C := (Finset.mem_inter.mp (hcons.symm ▸ Finset.mem_inter.mpr ⟨hs, hc⟩)).1
    exact (Finset.mem_inter.mp (htrace.symm ▸ hm)).1
  · have heq : B \ bag = (B \ childBag) ∪ (C \ bag) := by
      ext u
      simp only [Finset.mem_sdiff, Finset.mem_union]
      constructor
      · rintro ⟨hu, hn⟩
        by_cases hc : u ∈ childBag
        · exact Or.inr ⟨htrace ▸ Finset.mem_inter.mpr ⟨hu, hc⟩, hn⟩
        · exact Or.inl ⟨hu, hc⟩
      · rintro (⟨hu, hn⟩ | ⟨hu, hn⟩)
        · exact ⟨hu, fun hb ↦ hn (hrip (Finset.mem_inter.mpr ⟨hB hu, hb⟩))⟩
        · exact ⟨(Finset.mem_inter.mp (htrace.symm ▸ hu)).1, hn⟩
    have hd : Disjoint (B \ childBag) (C \ bag) := by
      rw [Finset.disjoint_left]
      intro u h1 h2
      exact (Finset.mem_sdiff.mp h1).2 (hC (Finset.mem_sdiff.mp h2).1)
    rw [heq]
    exact Finset.sum_union hd

private theorem td_decide_congr {p q : Prop} [Decidable p] [Decidable q] (h : p ↔ q) :
    decide p = decide q := by
  by_cases hp : p
  · simp [hp, h.mp hp]
  · have hq : ¬ q := fun hq ↦ hp (h.mpr hq)
    simp [hp, hq]

set_option maxHeartbeats 1000000 in
/-- Pointer traceback is a sound explicit support witness for every finite row.
The proof uses the actual stored winning child assignments. -/
theorem tabulatedTDTree_trace_sound {U : Type*} [DecidableEq U]
    (T : TDTree U) (hv : T.ValidDecomp) (w : U → ℝ) (H : Finset U) :
    ∀ S ⊆ T.rootBag \ H, ∀ v, tdSubtreeDP w H T S = some v →
      let B := (tabulateTDTree w H T).trace S
      B ⊆ T.subtreeVars \ H ∧ B ∩ T.rootBag = S ∧
        v = setCost w (B \ T.rootBag) ∧ T.sat (fun u ↦ decide (u ∈ B ∪ H)) = true := by
  induction T with
  | leaf bag loc =>
    intro S hS v hdp B
    have htrace : B = S := rfl
    rw [htrace]
    obtain ⟨B', hB', hb, hc, hs⟩ := tdSubtreeDP_sound (.leaf bag loc) hv w H hS hdp
    change B' ⊆ bag \ H at hB'
    change B' ∩ bag = S at hb
    have heq : B' = S := by
      rw [← hb, Finset.inter_eq_left.mpr (hB'.trans Finset.sdiff_subset)]
    simpa only [TDTree.subtreeVars, TDTree.rootBag, heq] using
      And.intro hB' (And.intro hb (And.intro hc hs))
  | unary bag loc child ih =>
    rcases hv with ⟨hlocCongr, hvc, hrip⟩
    intro S hS v hdp B
    change S ⊆ bag \ H at hS
    have hSbag : S ⊆ bag := hS.trans Finset.sdiff_subset
    have hloc : loc (fun u ↦ decide (u ∈ S ∪ (bag ∩ H))) = true := by
      by_contra hn
      simp only [tdSubtreeDP, hn, ↓reduceIte, reduceCtorEq] at hdp
    have he : tdEdgeTrans w H bag child (tdSubtreeDP w H child) S = some v := by
      simpa only [tdSubtreeDP, hloc, ↓reduceIte] using hdp
    obtain ⟨C, hC, hcons, hptr, hmap⟩ := tabulatedTDEdge_winning_pointer w H bag child
      (tabulateTDTree w H child).table S ((tabulatedTDEdge_eq_subtreeDP w H bag child S).trans he)
    rw [tabulateTDTree_value_eq w H child C hC] at hmap
    cases hc : tdSubtreeDP w H child C with
    | none => simp [hc] at hmap
    | some u =>
      simp only [hc, Option.map_some, Option.some.injEq] at hmap
      let BC := (tabulateTDTree w H child).trace C
      obtain ⟨hBC, htr, hcost, hsat⟩ := ih hvc C hC u hc
      have hBCvars : BC ⊆ child.subtreeVars := hBC.trans Finset.sdiff_subset
      obtain ⟨hinter, hinto, hcharge⟩ := td_child_support_glue w bag S child.rootBag
        child.subtreeVars BC C hSbag (hC.trans Finset.sdiff_subset) hBCvars hrip htr hcons
      have hB : B = S ∪ BC := by
        change (selectScoredTDEdge H bag child
          (scoreTDEdgeTable w H bag child (tabulateTDTree w H child).table) S).2 = some C at hptr
        dsimp [B]
        simp only [tabulateTDTree, TabulatedTDResult.trace]
        rw [tdTableLookup_map _ _ (by simpa using Finset.mem_powerset.mpr hS)]
        simp only [hloc, ↓reduceIte, hptr]
        rfl
      rw [hB]
      have htrB : (S ∪ BC) ∩ bag = S := by
        ext u
        simp only [Finset.mem_inter, Finset.mem_union]
        exact ⟨fun ⟨h, hb⟩ ↦ h.elim id (fun hc ↦ hinter (Finset.mem_inter.mpr ⟨hc, hb⟩)),
          fun hs ↦ ⟨Or.inl hs, hSbag hs⟩⟩
      refine ⟨Finset.union_subset
        (hS.trans (Finset.sdiff_subset_sdiff Finset.subset_union_left le_rfl))
        (hBC.trans (Finset.sdiff_subset_sdiff Finset.subset_union_right le_rfl)), htrB, ?_, ?_⟩
      · change v = setCost w ((S ∪ BC) \ bag)
        have heq : (S ∪ BC) \ bag = BC \ bag := by
          ext u; simp only [Finset.mem_sdiff, Finset.mem_union]
          exact ⟨fun ⟨h, hn⟩ ↦ ⟨h.resolve_left (fun hs ↦ hn (hSbag hs)), hn⟩,
            fun ⟨hc, hn⟩ ↦ ⟨Or.inr hc, hn⟩⟩
        rw [heq, hcharge, ← hcost]
        exact hmap.symm
      · have hsat' : child.sat (fun u ↦ decide (u ∈ (S ∪ BC) ∪ H)) = true := by
          rw [← hsat]
          apply child.sat_congr hvc
          intro u hu
          have heq : u ∈ S ∪ BC ↔ u ∈ BC :=
            ⟨fun h ↦ (Finset.mem_union.mp h).elim (hinto u hu) id, Finset.mem_union_right _⟩
          change decide (u ∈ (S ∪ BC) ∪ H) = decide (u ∈ BC ∪ H)
          apply td_decide_congr
          simpa only [Finset.mem_union] using or_congr heq Iff.rfl
        have hloc' : loc (fun u ↦ decide (u ∈ (S ∪ BC) ∪ H)) = true := by
          rw [← hloc]
          apply hlocCongr
          intro u hu
          have heq : u ∈ S ∪ BC ↔ u ∈ S :=
            ⟨fun h ↦ (htrB ▸ Finset.mem_inter.mpr ⟨h, hu⟩), Finset.mem_union_left _⟩
          apply td_decide_congr
          simp only [Finset.mem_union] at heq
          simp only [Finset.mem_union, Finset.mem_inter]
          tauto
        simp only [TDTree.sat, hloc', hsat', Bool.true_and]
  | join bag loc left right ihL ihR =>
    rcases hv with ⟨hlocCongr, hvL, hvR, hripL, hripR, hripLR⟩
    intro S hS v hdp B
    change S ⊆ bag \ H at hS
    have hSbag : S ⊆ bag := hS.trans Finset.sdiff_subset
    have hloc : loc (fun u ↦ decide (u ∈ S ∪ (bag ∩ H))) = true := by
      by_contra hn
      simp only [tdSubtreeDP, hn, ↓reduceIte, reduceCtorEq] at hdp
    simp only [tdSubtreeDP, hloc, ↓reduceIte] at hdp
    cases heL : tdEdgeTrans w H bag left (tdSubtreeDP w H left) S with
    | none => simp [heL] at hdp
    | some eL =>
      cases heR : tdEdgeTrans w H bag right (tdSubtreeDP w H right) S with
      | none => simp [heL, heR] at hdp
      | some eR =>
        simp only [heL, heR, Option.some.injEq] at hdp
        obtain ⟨CL, hCL, hconsL, hptrL, hmapL⟩ := tabulatedTDEdge_winning_pointer w H bag left
          (tabulateTDTree w H left).table S ((tabulatedTDEdge_eq_subtreeDP w H bag left S).trans heL)
        obtain ⟨CR, hCR, hconsR, hptrR, hmapR⟩ := tabulatedTDEdge_winning_pointer w H bag right
          (tabulateTDTree w H right).table S ((tabulatedTDEdge_eq_subtreeDP w H bag right S).trans heR)
        rw [tabulateTDTree_value_eq w H left CL hCL] at hmapL
        rw [tabulateTDTree_value_eq w H right CR hCR] at hmapR
        cases hcL : tdSubtreeDP w H left CL with
        | none => simp [hcL] at hmapL
        | some uL =>
          cases hcR : tdSubtreeDP w H right CR with
          | none => simp [hcR] at hmapR
          | some uR =>
            simp only [hcL, Option.map_some, Option.some.injEq] at hmapL
            simp only [hcR, Option.map_some, Option.some.injEq] at hmapR
            let BL := (tabulateTDTree w H left).trace CL
            let BR := (tabulateTDTree w H right).trace CR
            obtain ⟨hBL, htrL, hcostL, hsatL⟩ := ihL hvL CL hCL uL hcL
            obtain ⟨hBR, htrR, hcostR, hsatR⟩ := ihR hvR CR hCR uR hcR
            have hBLv : BL ⊆ left.subtreeVars := hBL.trans Finset.sdiff_subset
            have hBRv : BR ⊆ right.subtreeVars := hBR.trans Finset.sdiff_subset
            obtain ⟨hintL, hinL, hchargeL⟩ := td_child_support_glue w bag S left.rootBag
              left.subtreeVars BL CL hSbag (hCL.trans Finset.sdiff_subset) hBLv hripL htrL hconsL
            obtain ⟨hintR, hinR, hchargeR⟩ := td_child_support_glue w bag S right.rootBag
              right.subtreeVars BR CR hSbag (hCR.trans Finset.sdiff_subset) hBRv hripR htrR hconsR
            have hB : B = S ∪ BL ∪ BR := by
              change (selectScoredTDEdge H bag left
                (scoreTDEdgeTable w H bag left (tabulateTDTree w H left).table) S).2 = some CL at hptrL
              change (selectScoredTDEdge H bag right
                (scoreTDEdgeTable w H bag right (tabulateTDTree w H right).table) S).2 = some CR at hptrR
              dsimp [B]
              simp only [tabulateTDTree, TabulatedTDResult.trace]
              rw [tdTableLookup_map _ _ (by simpa using Finset.mem_powerset.mpr hS)]
              simp only [hloc, ↓reduceIte, hptrL, hptrR, Option.map_some, Option.getD_some]
              rfl
            rw [hB]
            have htrB : (S ∪ BL ∪ BR) ∩ bag = S := by
              ext u
              simp only [Finset.mem_inter, Finset.mem_union]
              constructor
              · rintro ⟨(hs | hl) | hr, hb⟩
                · exact hs
                · exact hintL (Finset.mem_inter.mpr ⟨hl, hb⟩)
                · exact hintR (Finset.mem_inter.mpr ⟨hr, hb⟩)
              · exact fun hs ↦ ⟨Or.inl (Or.inl hs), hSbag hs⟩
            refine ⟨Finset.union_subset (Finset.union_subset
              (hS.trans (Finset.sdiff_subset_sdiff
                (Finset.subset_union_left.trans Finset.subset_union_left) le_rfl))
              (hBL.trans (Finset.sdiff_subset_sdiff
                (Finset.subset_union_right.trans Finset.subset_union_left) le_rfl)))
              (hBR.trans (Finset.sdiff_subset_sdiff Finset.subset_union_right le_rfl)), htrB, ?_, ?_⟩
            · change v = setCost w ((S ∪ BL ∪ BR) \ bag)
              have heq : (S ∪ BL ∪ BR) \ bag = (BL \ bag) ∪ (BR \ bag) := by
                ext u
                simp only [Finset.mem_sdiff, Finset.mem_union]
                have hs : u ∈ S → u ∈ bag := fun hu ↦ hSbag hu
                tauto
              have hd : Disjoint (BL \ bag) (BR \ bag) := by
                rw [Finset.disjoint_left]
                intro u hl hr
                exact (Finset.mem_sdiff.mp hl).2 (hripLR (Finset.mem_inter.mpr
                  ⟨hBLv (Finset.mem_sdiff.mp hl).1, hBRv (Finset.mem_sdiff.mp hr).1⟩))
              rw [heq, show setCost w ((BL \ bag) ∪ (BR \ bag)) =
                setCost w (BL \ bag) + setCost w (BR \ bag) from Finset.sum_union hd,
                hchargeL, hchargeR, ← hcostL, ← hcostR, hmapL, hmapR]
              exact hdp.symm
            · have hL u (hu : u ∈ left.subtreeVars) : u ∈ S ∪ BL ∪ BR ↔ u ∈ BL := by
                simp only [Finset.mem_union]
                refine ⟨?_, fun h ↦ Or.inl (Or.inr h)⟩
                rintro ((hs | hl) | hr)
                · exact hinL u hu hs
                · exact hl
                · exact hinL u hu (hintR (Finset.mem_inter.mpr ⟨hr,
                    hripLR (Finset.mem_inter.mpr ⟨hu, hBRv hr⟩)⟩))
              have hR u (hu : u ∈ right.subtreeVars) : u ∈ S ∪ BL ∪ BR ↔ u ∈ BR := by
                simp only [Finset.mem_union]
                refine ⟨?_, Or.inr⟩
                rintro ((hs | hl) | hr)
                · exact hinR u hu hs
                · exact hinR u hu (hintL (Finset.mem_inter.mpr ⟨hl,
                    hripLR (Finset.mem_inter.mpr ⟨hBLv hl, hu⟩)⟩))
                · exact hr
              have hsatL' : left.sat (fun u ↦ decide (u ∈ (S ∪ BL ∪ BR) ∪ H)) = true := by
                rw [← hsatL]
                apply left.sat_congr hvL
                intro u hu
                change decide (u ∈ (S ∪ BL ∪ BR) ∪ H) = decide (u ∈ BL ∪ H)
                apply td_decide_congr
                simpa only [Finset.mem_union] using or_congr (hL u hu) Iff.rfl
              have hsatR' : right.sat (fun u ↦ decide (u ∈ (S ∪ BL ∪ BR) ∪ H)) = true := by
                rw [← hsatR]
                apply right.sat_congr hvR
                intro u hu
                change decide (u ∈ (S ∪ BL ∪ BR) ∪ H) = decide (u ∈ BR ∪ H)
                apply td_decide_congr
                simpa only [Finset.mem_union] using or_congr (hR u hu) Iff.rfl
              have hloc' : loc (fun u ↦ decide (u ∈ (S ∪ BL ∪ BR) ∪ H)) = true := by
                rw [← hloc]
                apply hlocCongr
                intro u hu
                have heq : u ∈ S ∪ BL ∪ BR ↔ u ∈ S :=
                  ⟨fun h ↦ htrB ▸ Finset.mem_inter.mpr ⟨h, hu⟩,
                    fun hs ↦ Finset.mem_union_left _ (Finset.mem_union_left _ hs)⟩
                apply td_decide_congr
                simp only [Finset.mem_union] at heq
                simp only [Finset.mem_union, Finset.mem_inter]
                tauto
              simp only [TDTree.sat, hloc', hsatL', hsatR', Bool.true_and]

/-- Exact count of materialized node-assignment transitions. Child candidate
scans in `tdEdgeTrans` are separate work, bounded exponentially in bag width. -/
def TDTree.tableTransitionEvaluations {U : Type*} [DecidableEq U] (H : Finset U) : TDTree U → ℕ
  | .leaf bag _ => 2 ^ (bag \ H).card
  | .unary bag _ child => 2 ^ (bag \ H).card + child.tableTransitionEvaluations H
  | .join bag _ left right =>
      2 ^ (bag \ H).card + left.tableTransitionEvaluations H + right.tableTransitionEvaluations H

def TDTree.nodeBagCards {U : Type*} [DecidableEq U] (H : Finset U) : TDTree U → List ℕ
  | .leaf bag _ => [(bag \ H).card]
  | .unary bag _ child => (bag \ H).card :: child.nodeBagCards H
  | .join bag _ left right => (bag \ H).card :: (left.nodeBagCards H ++ right.nodeBagCards H)

theorem td_table_transition_evaluations_eq_sum {U : Type*} [DecidableEq U]
    (T : TDTree U) (H : Finset U) :
    T.tableTransitionEvaluations H = ((T.nodeBagCards H).map (fun b ↦ 2 ^ b)).sum := by
  induction T with
  | leaf bag loc => simp [TDTree.tableTransitionEvaluations, TDTree.nodeBagCards]
  | unary bag loc child ih => simp [TDTree.tableTransitionEvaluations, TDTree.nodeBagCards, ih]
  | join bag loc left right ihL ihR =>
    simp [TDTree.tableTransitionEvaluations, TDTree.nodeBagCards, ihL, ihR, Nat.add_assoc]

theorem tabulateTDTree_table_length {U : Type*} [DecidableEq U] (w : U → ℝ) (H : Finset U)
    (T : TDTree U) : (tabulateTDTree w H T).table.length = 2 ^ (T.rootBag \ H).card := by
  cases T <;> simp [tabulateTDTree, TabulatedTDResult.table, TDTree.rootBag]

theorem td_table_transition_evaluations_bound {U : Type*} [DecidableEq U]
    (T : TDTree U) (H : Finset U) {t : ℕ} (ht : T.WidthBound t) :
    T.tableTransitionEvaluations H ≤ T.nodeCount * 2 ^ (t + 1) := by
  have bag_bound (bag : Finset U) (hb : bag.card ≤ t + 1) :
      2 ^ (bag \ H).card ≤ 2 ^ (t + 1) :=
    Nat.pow_le_pow_right (by omega) ((Finset.card_le_card Finset.sdiff_subset).trans hb)
  induction T with
  | leaf bag loc => simpa [TDTree.tableTransitionEvaluations, TDTree.nodeCount] using bag_bound bag ht
  | unary bag loc child ih =>
    have hb := bag_bound bag ht.1
    have hc := ih ht.2
    simp only [TDTree.tableTransitionEvaluations, TDTree.nodeCount]
    nlinarith
  | join bag loc left right ihL ihR =>
    have hb := bag_bound bag ht.1
    have hl := ihL ht.2.1
    have hr := ihR ht.2.2
    simp only [TDTree.tableTransitionEvaluations, TDTree.nodeCount]
    nlinarith

/-- The tabulated root objective inherits the existing soundness and global
optimality theorem, with no recursive child evaluation in its table lookups. -/
theorem tabulatedTDTree_root_objective_eq {U : Type*} [DecidableEq U]
    (w : U → ℝ) (H : Finset U) (T : TDTree U) :
    minOverFinset ((T.rootBag \ H).powerset) (fun S ↦
      (tdTableValue (tabulateTDTree w H T).table S).map
        (fun v ↦ v + setCost w S + setCost w H)) = T.extractForcedMinVal w H := by
  apply minOverFinset_congr
  intro S hS
  rw [tabulateTDTree_value_eq w H T S (Finset.mem_powerset.mp hS)]

/-- Build all tables once, choose the root row once, then follow its pointers. -/
noncomputable def extractTabulatedTD {U : Type*} [DecidableEq U]
    (T : TDTree U) (w : U → ℝ) (H : Finset U) : Option (ℝ × Finset U) := by
  classical
  let result := tabulateTDTree w H T
  let f := fun S ↦ (tdTableValue result.table S).map
    (fun v ↦ v + setCost w S + setCost w H)
  exact match hv : minOverFinset ((T.rootBag \ H).powerset) f with
    | none => none
    | some v =>
        let S := Classical.choose (minOverFinset_eq_some_witness hv)
        some (v, (result.traceInto S []).toFinset ∪ H)

theorem extractTabulatedTD_optimal {U : Type*} [DecidableEq U]
    (T : TDTree U) (hv : T.ValidDecomp) {t : ℕ} (ht : T.WidthBound t)
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) (H : Finset U) {v : ℝ} {A : Finset U}
    (hout : extractTabulatedTD T w H = some (v, A)) :
    H ⊆ A ∧ T.sat (fun u ↦ decide (u ∈ A)) = true ∧ v = setCost w A ∧
      ∀ B, H ⊆ B → T.sat (fun u ↦ decide (u ∈ B)) = true → v ≤ setCost w B := by
  classical
  unfold extractTabulatedTD at hout
  dsimp only at hout
  split at hout
  · contradiction
  · rename_i value hmin
    let S := Classical.choose (minOverFinset_eq_some_witness hmin)
    have hS := Classical.choose_spec (minOverFinset_eq_some_witness hmin)
    have hSsub : S ⊆ T.rootBag \ H := Finset.mem_powerset.mp hS.1
    have heq := Option.some.inj hout
    have hvval : value = v := congrArg Prod.fst heq
    have hA : (tabulateTDTree w H T).trace S ∪ H = A := by
      simpa only [TabulatedTDResult.traceInto_spec, List.toFinset_nil, Finset.union_empty] using
        congrArg Prod.snd heq
    have hmap := hS.2
    rw [tabulateTDTree_value_eq w H T S hSsub] at hmap
    cases hdp : tdSubtreeDP w H T S with
    | none => simp [hdp] at hmap
    | some u =>
      simp only [hdp, Option.map_some, Option.some.injEq] at hmap
      let B := (tabulateTDTree w H T).trace S
      obtain ⟨hB, htr, hcost, hsat⟩ := tabulatedTDTree_trace_sound T hv w H S hSsub u hdp
      have hd1 : Disjoint (B \ T.rootBag) S := by
        rw [Finset.disjoint_left]
        intro x hx hs
        exact (Finset.mem_sdiff.mp hx).2 ((hSsub.trans Finset.sdiff_subset) hs)
      have hu1 : (B \ T.rootBag) ∪ S = B := by
        rw [← htr]
        exact Finset.sdiff_union_inter B T.rootBag
      have hd2 : Disjoint B H := by
        rw [Finset.disjoint_left]
        intro x hx hh
        exact (Finset.mem_sdiff.mp (hB hx)).2 hh
      have hcostA : v = setCost w A := by
        rw [← hA]
        change v = setCost w (B ∪ H)
        rw [← hu1]
        rw [show setCost w (((B \ T.rootBag) ∪ S) ∪ H) =
          setCost w ((B \ T.rootBag) ∪ S) + setCost w H from
            Finset.sum_union (hu1.symm ▸ hd2),
          show setCost w ((B \ T.rootBag) ∪ S) = setCost w (B \ T.rootBag) + setCost w S from
            Finset.sum_union hd1, ← hcost]
        exact hvval ▸ hmap.symm
      have hroot : T.extractForcedMinVal w H = some v := by
        rw [← tabulatedTDTree_root_objective_eq w H T, hmin, hvval]
      exact ⟨hA ▸ Finset.subset_union_right, hA ▸ hsat, hcostA,
        (thm4B_2_tree_decomp_tropical_extraction T hv ht hw H).2.1 v hroot |>.2⟩

def TabulatedTDResult.rowCount {U : Type*} : TabulatedTDResult U → ℕ
  | .leaf table => table.length
  | .unary table child => table.length + child.rowCount
  | .join table left right => table.length + left.rowCount + right.rowCount

theorem tabulateTDTree_rowCount {U : Type*} [DecidableEq U]
    (w : U → ℝ) (H : Finset U) (T : TDTree U) :
    (tabulateTDTree w H T).rowCount = T.tableTransitionEvaluations H := by
  induction T with
  | leaf bag loc => simp [tabulateTDTree, TabulatedTDResult.rowCount, TDTree.tableTransitionEvaluations]
  | unary bag loc child ih =>
    simp [tabulateTDTree, TabulatedTDResult.rowCount, TDTree.tableTransitionEvaluations, ih]
  | join bag loc left right ihL ihR =>
    simp [tabulateTDTree, TabulatedTDResult.rowCount, TDTree.tableTransitionEvaluations, ihL, ihR]

theorem scoreTDEdgeTable_length {U : Type*} [DecidableEq U]
    (w : U → ℝ) (H bag : Finset U) (child : TDTree U)
    (table : List (Finset U × TDTableCell U)) :
    (scoreTDEdgeTable w H bag child table).length = 2 ^ (child.rootBag \ H).card := by
  simp [scoreTDEdgeTable]

/-- Arithmetic edge scores are computed once per child assignment, then reused
by every parent assignment. Every non-root node contributes one score table. -/
def TDTree.edgeTransitionEvaluations {U : Type*} [DecidableEq U] (H : Finset U) : TDTree U → ℕ
  | .leaf _ _ => 0
  | .unary _ _ child => 2 ^ (child.rootBag \ H).card + child.edgeTransitionEvaluations H
  | .join _ _ left right => 2 ^ (left.rootBag \ H).card + 2 ^ (right.rootBag \ H).card +
      left.edgeTransitionEvaluations H + right.edgeTransitionEvaluations H

theorem td_edge_transition_evaluations_add_root {U : Type*} [DecidableEq U]
    (T : TDTree U) (H : Finset U) :
    T.edgeTransitionEvaluations H + 2 ^ (T.rootBag \ H).card = T.tableTransitionEvaluations H := by
  induction T with
  | leaf bag loc => simp [TDTree.edgeTransitionEvaluations, TDTree.tableTransitionEvaluations, TDTree.rootBag]
  | unary bag loc child ih =>
    change 2 ^ (child.rootBag \ H).card + child.edgeTransitionEvaluations H +
      2 ^ (bag \ H).card = 2 ^ (bag \ H).card + child.tableTransitionEvaluations H
    omega
  | join bag loc left right ihL ihR =>
    change 2 ^ (left.rootBag \ H).card + 2 ^ (right.rootBag \ H).card +
      left.edgeTransitionEvaluations H + right.edgeTransitionEvaluations H + 2 ^ (bag \ H).card =
        2 ^ (bag \ H).card + left.tableTransitionEvaluations H + right.tableTransitionEvaluations H
    omega

theorem td_edge_transition_evaluations_bound {U : Type*} [DecidableEq U]
    (T : TDTree U) (H : Finset U) {t : ℕ} (ht : T.WidthBound t) :
    T.edgeTransitionEvaluations H ≤ ((T.nodeBagCards H).map (fun b ↦ 2 ^ b)).sum ∧
      ((T.nodeBagCards H).map (fun b ↦ 2 ^ b)).sum ≤ T.nodeCount * 2 ^ (t + 1) := by
  rw [← td_table_transition_evaluations_eq_sum]
  exact ⟨(Nat.le_add_right (T.edgeTransitionEvaluations H) (2 ^ (T.rootBag \ H).card)).trans_eq
      (td_edge_transition_evaluations_add_root T H),
    td_table_transition_evaluations_bound T H ht⟩

/-- Candidate compatibility/minimum comparisons read stored edge scores. Their
additional scan work is counted separately from arithmetic transition evaluation. -/
def TDTree.edgeCandidateEvaluations {U : Type*} [DecidableEq U] (H : Finset U) : TDTree U → ℕ
  | .leaf _ _ => 0
  | .unary bag _ child => 2 ^ (bag \ H).card * 2 ^ (child.rootBag \ H).card +
      child.edgeCandidateEvaluations H
  | .join bag _ left right =>
      2 ^ (bag \ H).card * (2 ^ (left.rootBag \ H).card + 2 ^ (right.rootBag \ H).card) +
        left.edgeCandidateEvaluations H + right.edgeCandidateEvaluations H

theorem td_edge_candidate_evaluations_bound {U : Type*} [DecidableEq U]
    (T : TDTree U) (H : Finset U) {t : ℕ} (ht : T.WidthBound t) :
    T.edgeCandidateEvaluations H ≤ 2 * T.nodeCount * 2 ^ (2 * (t + 1)) := by
  have root_bound (C : TDTree U) (hc : C.WidthBound t) :
      2 ^ (C.rootBag \ H).card ≤ 2 ^ (t + 1) := by
    have hb : C.rootBag.card ≤ t + 1 := by
      cases C with
      | leaf _ _ => exact hc
      | unary _ _ _ => exact hc.1
      | join _ _ _ _ => exact hc.1
    exact Nat.pow_le_pow_right (by omega) ((Finset.card_le_card Finset.sdiff_subset).trans hb)
  have hsquare : (2 : ℕ) ^ (2 * (t + 1)) = (2 ^ (t + 1)) * (2 ^ (t + 1)) := by
    rw [two_mul, pow_add]
  induction T with
  | leaf bag loc => simp [TDTree.edgeCandidateEvaluations]
  | unary bag loc child ih =>
    have hp := root_bound (.unary bag loc child) ht
    have hc := root_bound child ht.2
    have hi := ih ht.2
    simp only [TDTree.rootBag] at hp
    simp only [TDTree.edgeCandidateEvaluations, TDTree.nodeCount]
    rw [hsquare] at hi ⊢
    nlinarith [Nat.mul_le_mul hp hc]
  | join bag loc left right ihL ihR =>
    have hp := root_bound (.join bag loc left right) ht
    have hl := root_bound left ht.2.1
    have hr := root_bound right ht.2.2
    have hL := ihL ht.2.1
    have hR := ihR ht.2.2
    simp only [TDTree.rootBag] at hp
    simp only [TDTree.edgeCandidateEvaluations, TDTree.nodeCount]
    rw [hsquare] at hL hR ⊢
    nlinarith [Nat.mul_le_mul hp (Nat.add_le_add hl hr)]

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
      (_ : m ≤ J.card) (_ : V ⊆ J),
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

/-! ### Theorem 4B(3) Full Johnson Covering Equivalence, Threshold Contraction, and `m = ⌈ℓ/ε⌉ - 1` -/

/-- Theorem 4B(3) Two-Way Johnson Covering Equivalence (Vol. I Eq. 4.5n & Vol. III §D.7(3)):
On `J.powersetCard m` (`1 ≤ ℓ ≤ m ≤ k = |J|`, `0 ≤ ε`, `ε m < ℓ`, `r = ⌊ε m⌋`), a subset
`ℛ ⊆ J.powersetCard m` achieves `(1 + ε)`-`UR` across `{V ⊆ J | |V| ≤ ℓ}` **if and only if**
`ℛ` covers `J.powersetCard m` within Johnson distance `|B \ A| ≤ r`. -/
theorem thm4B_3_ur_iff_johnson_cover {U : Type*} [DecidableEq U]
    {J : Finset U} {k m ℓ : ℕ} {ε : ℝ}
    (_hJk : J.card = k) (hℓ1 : 1 ≤ ℓ) (hℓm : ℓ ≤ m) (_hmk : m ≤ k)
    (hε0 : 0 ≤ ε) (hεm_lt : ε * (m : ℝ) < (ℓ : ℝ))
    {ℛ : Finset (Finset U)} (hℛ_sub : ℛ ⊆ J.powersetCard m) :
    let r := Nat.floor (ε * (m : ℝ))
    (∀ B ∈ J.powersetCard m, ∃ A ∈ ℛ, ∀ V ⊆ J, V.card ≤ ℓ →
      ((A ∪ V).card : ℝ) ≤ (1 + ε) * ((B ∪ V).card : ℝ)) ↔
    (∀ B ∈ J.powersetCard m, ∃ A ∈ ℛ, (B \ A).card ≤ r) := by
  intro r
  have hm_pos : (0 : ℝ) < (m : ℝ) := by
    have : 1 ≤ m := le_trans hℓ1 hℓm
    positivity
  have hdenom : 0 < (m : ℝ) - (1 - (1 : ℝ)) * (ℓ : ℝ) := by simpa using hm_pos
  have hp1_eq : ∀ X V : Finset U,
      paramCost (fun _ : U ↦ (1 : ℝ)) 1 X V = ((X ∪ V).card : ℝ) := by
    intro X V
    unfold paramCost
    have hs := setCost_sdiff_add_inter (fun _ : U ↦ (1 : ℝ)) X V
    have hu := setCost_union_add_inter (fun _ : U ↦ (1 : ℝ)) X V
    have hc : ∀ S : Finset U, setCost (fun _ : U ↦ (1 : ℝ)) S = (S.card : ℝ) :=
      fun S ↦ by simp [setCost]
    linarith [hc (X ∪ V)]
  constructor
  · intro hur B hB
    rcases Finset.mem_powersetCard.mp hB with ⟨hBJ, hBm⟩
    rcases hur B hB with ⟨A, hA, hdom⟩
    rcases Finset.mem_powersetCard.mp (hℛ_sub hA) with ⟨hAJ, hAm⟩
    rcases (thm4A_3_uniform_family_supremum_identity hAJ hBJ hAm hBm hℓ1 hℓm
      zero_le_one le_rfl hdenom).2 with ⟨V_star, hVsJ, hVsℓ, hsup_eq⟩
    rw [hp1_eq A V_star, hp1_eq B V_star] at hsup_eq
    have hVs_pos : (0 : ℝ) < ((B ∪ V_star).card : ℝ) := by
      have : m ≤ (B ∪ V_star).card := hBm ▸ Finset.card_le_card Finset.subset_union_left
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
    rw [min_eq_right hBA_lt_ℓ.le] at hq_le
    exact ⟨A, hA, Nat.le_floor hq_le⟩
  · intro hcov B hB
    rcases Finset.mem_powersetCard.mp hB with ⟨hBJ, hBm⟩
    rcases hcov B hB with ⟨A, hA, hBA_r⟩
    rcases Finset.mem_powersetCard.mp (hℛ_sub hA) with ⟨hAJ, hAm⟩
    refine ⟨A, hA, fun V hVJ hVℓ ↦ ?_⟩
    rcases (thm4A_3_uniform_family_supremum_identity hAJ hBJ hAm hBm hℓ1 hℓm
      zero_le_one le_rfl hdenom).1 V hVJ hVℓ with ⟨hpB_pos, hratio⟩
    rw [hp1_eq B V] at hpB_pos
    rw [hp1_eq A V, hp1_eq B V] at hratio
    simp only [sub_self, zero_mul, sub_zero] at hratio
    have hq_le_εm : ((min ℓ (B \ A).card : ℕ) : ℝ) ≤ ε * (m : ℝ) := by
      have hq_le_r : min ℓ (B \ A).card ≤ r := le_trans (min_le_right _ _) hBA_r
      have hq_real : ((min ℓ (B \ A).card : ℕ) : ℝ) ≤ (r : ℝ) := by exact_mod_cast hq_le_r
      exact le_trans hq_real (Nat.floor_le (mul_nonneg hε0 (Nat.cast_nonneg m)))
    have htarget_le : 1 + ((min ℓ (B \ A).card : ℕ) : ℝ) / (m : ℝ) ≤ 1 + ε := by
      have hdiv : ((min ℓ (B \ A).card : ℕ) : ℝ) / (m : ℝ) ≤ ε :=
        (div_le_iff₀ hm_pos).mpr (by linarith)
      linarith
    exact (div_le_iff₀ hpB_pos).mp (le_trans hratio htarget_le)

/-- Upward-closed monotone threshold support family `ℱ_{≥ m} = {B ⊆ J | m ≤ |B|}` (Vol. I Thm 4B(3)). -/
def thresholdFamily {U : Type*} [DecidableEq U] (J : Finset U) (m : ℕ) : Finset (Finset U) :=
  J.powerset.filter fun B ↦ m ≤ B.card

/-- Theorem 4B(3) Upward-Closed Threshold Contraction & Exact Equivalence (Vol. III §D.7(3)):
1. Contracting each `A ∈ ℛ ⊆ thresholdFamily J m` to an `m`-element subset `A' ⊆ A` maps any
   `(1 + ε)`-`UR` representative family on `thresholdFamily J m` to a `(1 + ε)`-`UR` family
   `ℛ_m ⊆ J.powersetCard m` with `|ℛ_m| ≤ |ℛ|`, transferring the Johnson covering lower bound
   to arbitrary upward-closed threshold supports;
2. Conversely, any `(1 + ε)`-`UR` family `ℛ_m ⊆ J.powersetCard m` is ALREADY `(1 + ε)`-`UR` across
   the entire upward-closed `thresholdFamily J m`! -/
theorem thm4B_3_threshold_family_contraction {U : Type*} [DecidableEq U]
    {J : Finset U} {k m ℓ : ℕ} {ε : ℝ}
    (hJk : J.card = k) (hℓ1 : 1 ≤ ℓ) (hℓm : ℓ ≤ m) (hmk : m ≤ k)
    (hε0 : 0 ≤ ε) (hεm_lt : ε * (m : ℝ) < (ℓ : ℝ)) :
    let r := Nat.floor (ε * (m : ℝ))
    (∀ ℛ ⊆ thresholdFamily J m,
      (∀ B ∈ thresholdFamily J m, ∃ A ∈ ℛ, ∀ V ⊆ J, V.card ≤ ℓ →
        ((A ∪ V).card : ℝ) ≤ (1 + ε) * ((B ∪ V).card : ℝ)) →
      (∃ ℛ_m ⊆ J.powersetCard m, ℛ_m.card ≤ ℛ.card ∧
        ∀ B ∈ J.powersetCard m, ∃ A' ∈ ℛ_m, (B \ A').card ≤ r) ∧
      k.choose m ≤ ℛ.card * ∑ i ∈ Finset.range (r + 1), m.choose i * (k - m).choose i) ∧
    (∀ ℛ_m ⊆ J.powersetCard m,
      (∀ B ∈ J.powersetCard m, ∃ A ∈ ℛ_m, (B \ A).card ≤ r) →
      ℛ_m ⊆ thresholdFamily J m ∧
      ∀ X ∈ thresholdFamily J m, ∃ A ∈ ℛ_m, ∀ V ⊆ J, V.card ≤ ℓ →
        ((A ∪ V).card : ℝ) ≤ (1 + ε) * ((X ∪ V).card : ℝ)) := by
  intro r
  have hpow_sub_th : J.powersetCard m ⊆ thresholdFamily J m := by
    intro B hB
    rcases Finset.mem_powersetCard.mp hB with ⟨hBJ, hBm⟩
    exact Finset.mem_filter.mpr ⟨Finset.mem_powerset.mpr hBJ, hBm.ge⟩
  refine ⟨?_, ?_⟩
  · intro ℛ hℛ_sub hur
    have hex_sub : ∀ A ∈ ℛ, ∃ A' ⊆ A, A'.card = m := by
      intro A hA
      exact Finset.exists_subset_card_eq (Finset.mem_filter.mp (hℛ_sub hA)).2
    choose shrink hshrink_sub hshrink_card using hex_sub
    let ℛ_m := ℛ.attach.image fun x ↦ shrink x.1 x.2
    have hℛm_sub : ℛ_m ⊆ J.powersetCard m := by
      intro A' hA'
      rcases Finset.mem_image.mp hA' with ⟨⟨A, hA⟩, _, rfl⟩
      have hAJ : A ⊆ J := Finset.mem_powerset.mp (Finset.mem_filter.mp (hℛ_sub hA)).1
      exact Finset.mem_powersetCard.mpr
        ⟨Finset.Subset.trans (hshrink_sub A hA) hAJ, hshrink_card A hA⟩
    have hℛm_card : ℛ_m.card ≤ ℛ.card :=
      le_trans Finset.card_image_le (le_of_eq Finset.card_attach)
    have hℛm_ur : ∀ B ∈ J.powersetCard m, ∃ A' ∈ ℛ_m, ∀ V ⊆ J, V.card ≤ ℓ →
        ((A' ∪ V).card : ℝ) ≤ (1 + ε) * ((B ∪ V).card : ℝ) := by
      intro B hB
      rcases hur B (hpow_sub_th hB) with ⟨A, hA, hdom⟩
      let A' := shrink A hA
      have hA'_mem : A' ∈ ℛ_m :=
        Finset.mem_image_of_mem (fun x : {x // x ∈ ℛ} ↦ shrink x.1 x.2)
          (Finset.mem_attach _ ⟨A, hA⟩)
      refine ⟨A', hA'_mem, fun V hVJ hVℓ ↦ ?_⟩
      have hmono : ((A' ∪ V).card : ℝ) ≤ ((A ∪ V).card : ℝ) := by
        exact_mod_cast Finset.card_le_card (Finset.union_subset_union_left (hshrink_sub A hA))
      exact le_trans hmono (hdom V hVJ hVℓ)
    have hℛm_cov : ∀ B ∈ J.powersetCard m, ∃ A' ∈ ℛ_m, (B \ A').card ≤ r :=
      (thm4B_3_ur_iff_johnson_cover hJk hℓ1 hℓm hmk hε0 hεm_lt hℛm_sub).mp hℛm_ur
    have hlow_m := thm4B_3_johnson_covering_lower_bound.1 hJk hℓ1 hℓm hmk hε0 hεm_lt
      ℛ_m hℛm_sub hℛm_ur
    exact ⟨⟨ℛ_m, hℛm_sub, hℛm_card, hℛm_cov⟩,
      le_trans hlow_m (Nat.mul_le_mul_right _ hℛm_card)⟩
  · intro ℛ_m hℛm_sub hcov
    have hℛm_ur := (thm4B_3_ur_iff_johnson_cover hJk hℓ1 hℓm hmk hε0 hεm_lt hℛm_sub).mpr hcov
    refine ⟨Finset.Subset.trans hℛm_sub hpow_sub_th, fun X hX ↦ ?_⟩
    rcases Finset.mem_filter.mp hX with ⟨hXJ_pow, hXm⟩
    have hXJ : X ⊆ J := Finset.mem_powerset.mp hXJ_pow
    rcases Finset.exists_subset_card_eq hXm with ⟨B, hBX, hBm⟩
    have hB_mem : B ∈ J.powersetCard m :=
      Finset.mem_powersetCard.mpr ⟨Finset.Subset.trans hBX hXJ, hBm⟩
    rcases hℛm_ur B hB_mem with ⟨A, hA, hdom⟩
    refine ⟨A, hA, fun V hVJ hVℓ ↦ ?_⟩
    have hBV_le_XV : ((B ∪ V).card : ℝ) ≤ ((X ∪ V).card : ℝ) := by
      exact_mod_cast Finset.card_le_card (Finset.union_subset_union_left hBX)
    exact le_trans (hdom V hVJ hVℓ) (mul_le_mul_of_nonneg_left hBV_le_XV (by linarith))

/-- Theorem 4B(3) Explicit `m = ⌈ℓ / ε⌉ - 1` XP Degree Instantiation (Vol. I Eq. 4.5n & Vol. III §D.7(3)):
For any `1 ≤ ℓ`, `0 < ε ≤ 1 / 2`, and `m := ⌈ℓ / ε⌉ - 1 ≤ k = |J|`:
1. `ℓ ≤ m`, `ε * m < ℓ`, and the XP residual degree satisfies `ℓ / (4 * ε) ≤ m - ⌊ε * m⌋`;
2. Every `(1 + ε)`-`UR` subfamily `ℛ` on `thresholdFamily J m` (or `J.powersetCard m`) obeys the
   unconditional Johnson covering lower bound;
3. At `ℓ = 1`, `r = ⌊ε * m⌋ = 0` so `|ℛ| ≥ C(k, ⌈1 / ε⌉ - 1)`, matching Theorem 4B(1)'s leading binomial! -/
theorem thm4B_3_ceil_minus_one_instantiation {U : Type*} [DecidableEq U]
    {J : Finset U} {k ℓ : ℕ} {ε : ℝ}
    (hJk : J.card = k) (hℓ1 : 1 ≤ ℓ) (hε0 : 0 < ε) (hε_half : ε ≤ 1 / 2)
    (hmk : Nat.ceil ((ℓ : ℝ) / ε) - 1 ≤ k) :
    let m := Nat.ceil ((ℓ : ℝ) / ε) - 1
    let r := Nat.floor (ε * (m : ℝ))
    ℓ ≤ m ∧ ε * (m : ℝ) < (ℓ : ℝ) ∧
    (ℓ : ℝ) / (4 * ε) ≤ (m : ℝ) - (r : ℝ) ∧
    (∀ ℛ ⊆ thresholdFamily J m,
      (∀ B ∈ thresholdFamily J m, ∃ A ∈ ℛ, ∀ V ⊆ J, V.card ≤ ℓ →
        ((A ∪ V).card : ℝ) ≤ (1 + ε) * ((B ∪ V).card : ℝ)) →
      k.choose m ≤ ℛ.card * ∑ i ∈ Finset.range (r + 1), m.choose i * (k - m).choose i) ∧
    (ℓ = 1 → r = 0 ∧
      ∀ ℛ ⊆ thresholdFamily J m,
        (∀ B ∈ thresholdFamily J m, ∃ A ∈ ℛ, ∀ V ⊆ J, V.card ≤ 1 →
          ((A ∪ V).card : ℝ) ≤ (1 + ε) * ((B ∪ V).card : ℝ)) →
        k.choose m ≤ ℛ.card) := by
  intro m r
  let c := Nat.ceil ((ℓ : ℝ) / ε)
  have hℓ_pos : (1 : ℝ) ≤ (ℓ : ℝ) := by exact_mod_cast hℓ1
  have hdiv_ge_2ℓ : 2 * (ℓ : ℝ) ≤ (ℓ : ℝ) / ε := by
    rw [le_div_iff₀ hε0]
    nlinarith
  have hc_ge_2ℓ : 2 * ℓ ≤ c := by
    have hreal : ((2 * ℓ : ℕ) : ℝ) ≤ (c : ℝ) := by
      push_cast
      exact le_trans hdiv_ge_2ℓ (Nat.le_ceil _)
    exact_mod_cast hreal
  have hℓm : ℓ ≤ m := by dsimp [m, c] at *; omega
  have hm_lt_div : (m : ℝ) < (ℓ : ℝ) / ε := by
    by_contra hge
    push Not at hge
    have hc_le : c ≤ m := Nat.ceil_le.mpr hge
    dsimp [m, c] at *; omega
  have hεm_lt : ε * (m : ℝ) < (ℓ : ℝ) := by
    have hm := (lt_div_iff₀ hε0).mp hm_lt_div
    linarith
  have hm_ge_half : (ℓ : ℝ) / (2 * ε) ≤ (m : ℝ) := by
    have hc_real : (ℓ : ℝ) / ε ≤ (c : ℝ) := Nat.le_ceil _
    have hc1 : 1 ≤ c := by omega
    have hm_cast : (m : ℝ) = (c : ℝ) - 1 := by
      have hnat : m + 1 = c := by dsimp [m]; omega
      have hreal : (m : ℝ) + 1 = (c : ℝ) := by exact_mod_cast hnat
      linarith
    have h2 : (2 : ℝ) ≤ (ℓ : ℝ) / ε := by linarith
    have hhalf_eq : (ℓ : ℝ) / (2 * ε) = ((ℓ : ℝ) / ε) / 2 := by
      field_simp [ne_of_gt hε0]
    rw [hm_cast, hhalf_eq]
    linarith
  have hr_le : (r : ℝ) ≤ ε * (m : ℝ) := Nat.floor_le (mul_nonneg hε0.le (Nat.cast_nonneg m))
  have hxp_gap : (ℓ : ℝ) / (4 * ε) ≤ (m : ℝ) - (r : ℝ) :=
    thm4B_3_johnson_covering_lower_bound.{0}.2 hε0 hε_half hm_ge_half hr_le
  have hth_low : ∀ ℛ ⊆ thresholdFamily J m,
      (∀ B ∈ thresholdFamily J m, ∃ A ∈ ℛ, ∀ V ⊆ J, V.card ≤ ℓ →
        ((A ∪ V).card : ℝ) ≤ (1 + ε) * ((B ∪ V).card : ℝ)) →
      k.choose m ≤ ℛ.card * ∑ i ∈ Finset.range (r + 1), m.choose i * (k - m).choose i :=
    fun ℛ hsub hur ↦
      (thm4B_3_threshold_family_contraction hJk hℓ1 hℓm hmk hε0.le hεm_lt).1 ℛ hsub hur |>.2
  refine ⟨hℓm, hεm_lt, hxp_gap, hth_low, fun hℓ_eq1 ↦ ?_⟩
  have hr0 : r = 0 := by
    dsimp [r]
    refine Nat.floor_eq_zero.mpr ?_
    subst hℓ_eq1
    simpa using hεm_lt
  refine ⟨hr0, fun ℛ hsub hur ↦ ?_⟩
  have hbound := hth_low ℛ hsub (by simpa [hℓ_eq1] using hur)
  rw [hr0] at hbound
  simpa using hbound

/-! ### Theorem 4B(4) & Counterexample C43(b): Explicit Layered OBDD Automaton & 3-Tier Separation -/

/-- State space `Layer (0 .. k) × CountState (0 .. m + 1)` of the explicit layered OBDD for
`{S ⊆ Fin k | |S| = m}`, where count `m + 1` is the deterministic overflow reject sink
(Vol. I Theorem 4B(4) & Vol. III §D.7(4)). -/
abbrev OBDDState (k m : ℕ) := Fin (k + 1) × Fin (m + 2)

/-- Capped count update on `Fin (m + 2)` (`0 .. m` plus overflow sink `m + 1`). -/
def stepOBDDCount (m : ℕ) (c : Fin (m + 2)) (bit : Bool) : Fin (m + 2) :=
  if bit then ⟨min (c.val + 1) (m + 1), by omega⟩ else c

/-- Deterministic OBDD transition advancing layer `i → min (i + 1) k` and updating count capped at `m + 1`. -/
def stepOBDD (k m : ℕ) (st : OBDDState k m) (bit : Bool) : OBDDState k m :=
  (⟨min (st.1.val + 1) k, by omega⟩, stepOBDDCount m st.2 bit)

/-- Accepting terminal condition at terminal layer `k`: exact count `c = m`. -/
def acceptOBDD (k m : ℕ) (st : OBDDState k m) : Bool :=
  decide (st.1.val = k ∧ st.2.val = m)

/-- Prefix execution of the layered OBDD over variables `0 .. n - 1` (`n ≤ k`). -/
def runOBDDPrefix (k m : ℕ) (S : Finset (Fin k)) : (n : ℕ) → n ≤ k → OBDDState k m
  | 0, _ => (⟨0, Nat.zero_lt_succ k⟩, ⟨0, by omega⟩)
  | n + 1, hn =>
      let prev := runOBDDPrefix k m S n (Nat.le_of_succ_le hn)
      stepOBDD k m prev (decide (⟨n, hn⟩ ∈ S))

/-- Full layered OBDD evaluation on `S : Finset (Fin k)`. -/
def evalOBDD (k m : ℕ) (S : Finset (Fin k)) : Bool :=
  acceptOBDD k m (runOBDDPrefix k m S k le_rfl)

/-- Reachable state set of the layered `(k, m)`-OBDD across all inputs `S ⊆ Fin k` and layers `0 .. k`. -/
def reachableOBDDStates (k m : ℕ) : Finset (OBDDState k m) :=
  Finset.univ.filter fun st ↦
    ∃ (S : Finset (Fin k)) (n : ℕ) (hn : n ≤ k), runOBDDPrefix k m S n hn = st

/-- Prefix slice `{x ∈ S | x.val < n}` of `S : Finset (Fin k)`. -/
def obddPrefixSlice {k : ℕ} (S : Finset (Fin k)) (n : ℕ) : Finset (Fin k) :=
  S.filter fun x ↦ x.val < n

theorem runOBDDPrefix_invariant (k m : ℕ) (S : Finset (Fin k)) :
    ∀ (n : ℕ) (hn : n ≤ k),
      (runOBDDPrefix k m S n hn).1.val = n ∧
        (runOBDDPrefix k m S n hn).2.val = min (obddPrefixSlice S n).card (m + 1) := by
  intro n
  induction n with
  | zero =>
    intro _
    have hempty : obddPrefixSlice S 0 = ∅ := by
      ext x; simp [obddPrefixSlice]
    simp [runOBDDPrefix, hempty]
  | succ n ih =>
    intro hn
    rcases ih (Nat.le_of_succ_le hn) with ⟨hlay, hcnt⟩
    have hlay_next : (runOBDDPrefix k m S (n + 1) hn).1.val = n + 1 := by
      change min ((runOBDDPrefix k m S n (Nat.le_of_succ_le hn)).1.val + 1) k = n + 1
      rw [hlay]
      exact min_eq_left hn
    let xn : Fin k := ⟨n, hn⟩
    have hxn_not : xn ∉ obddPrefixSlice S n := by
      simp [obddPrefixSlice, xn]
    by_cases hmem : xn ∈ S
    · have hslice : obddPrefixSlice S (n + 1) = insert xn (obddPrefixSlice S n) := by
        ext x
        simp only [obddPrefixSlice, Finset.mem_filter, Finset.mem_insert]
        constructor
        · rintro ⟨hxS, hlt⟩
          by_cases hxeq : x.val = n
          · exact Or.inl (Fin.ext hxeq)
          · exact Or.inr ⟨hxS, by omega⟩
        · rintro (rfl | ⟨hxS, hlt⟩)
          · exact ⟨hmem, Nat.lt_succ_self n⟩
          · exact ⟨hxS, Nat.lt_succ_of_lt hlt⟩
      have hcard_succ : (obddPrefixSlice S (n + 1)).card = (obddPrefixSlice S n).card + 1 := by
        rw [hslice, Finset.card_insert_of_notMem hxn_not]
      change (⟨n, hn⟩ : Fin k) ∈ S at hmem
      refine ⟨hlay_next, ?_⟩
      change (stepOBDDCount m (runOBDDPrefix k m S n (Nat.le_of_succ_le hn)).2
        (decide ((⟨n, hn⟩ : Fin k) ∈ S))).val = min (obddPrefixSlice S (n + 1)).card (m + 1)
      simp only [stepOBDDCount, hmem, decide_true, ↓reduceIte]
      rw [hcnt, hcard_succ]
      omega
    · have hslice : obddPrefixSlice S (n + 1) = obddPrefixSlice S n := by
        ext x
        simp only [obddPrefixSlice, Finset.mem_filter]
        constructor
        · rintro ⟨hxS, hlt⟩
          have hne : x.val ≠ n := by
            intro hv
            have hxeq : x = xn := Fin.ext hv
            exact hmem (hxeq ▸ hxS)
          exact ⟨hxS, by omega⟩
        · rintro ⟨hxS, hlt⟩
          exact ⟨hxS, Nat.lt_succ_of_lt hlt⟩
      change (⟨n, hn⟩ : Fin k) ∉ S at hmem
      refine ⟨hlay_next, ?_⟩
      change (stepOBDDCount m (runOBDDPrefix k m S n (Nat.le_of_succ_le hn)).2
        (decide ((⟨n, hn⟩ : Fin k) ∈ S))).val = min (obddPrefixSlice S (n + 1)).card (m + 1)
      simp only [stepOBDDCount, hmem, decide_false, Bool.false_eq_true, ↓reduceIte]
      simp only [hcnt, hslice]

/-- Exactness & polynomial state bound of the explicit layered OBDD (`evalOBDD k m S = true ↔ S.card = m`
and `|reachableOBDDStates k m| ≤ (k + 1) * (m + 2)`). -/
theorem evalOBDD_iff_card_eq_and_state_bound (k m : ℕ) :
    (∀ S : Finset (Fin k), (evalOBDD k m S = true ↔ S.card = m)) ∧
    (reachableOBDDStates k m).card ≤ (k + 1) * (m + 2) := by
  refine ⟨fun S ↦ ?_, ?_⟩
  · rcases runOBDDPrefix_invariant k m S k le_rfl with ⟨hlay, hcnt⟩
    have hslice_all : obddPrefixSlice S k = S := by
      ext x; simp [obddPrefixSlice]
    rw [hslice_all] at hcnt
    unfold evalOBDD acceptOBDD
    simp only [decide_eq_true_eq, hlay, hcnt, true_and]
    omega
  · calc (reachableOBDDStates k m).card
        ≤ (Finset.univ : Finset (OBDDState k m)).card :=
          Finset.card_le_card (Finset.subset_univ _)
      _ = (k + 1) * (m + 2) := by
          simp [OBDDState]

/-- Active layer/count nodes plus ONE shared overflow sink.  Unlike `OBDDState`,
overflow does not carry a layer index, so it occupies one node in the whole graph. -/
abbrev ExactMOBDDState (k m : ℕ) := Option (Fin (k + 1) × Fin (m + 1))

def compactOBDDState {k m : ℕ} (st : OBDDState k m) : ExactMOBDDState k m :=
  if hc : st.2.val ≤ m then some (st.1, ⟨st.2.val, by omega⟩) else none

/-- The transition at the next ordered variable: `none` is the absorbing reject sink. -/
def stepExactMOBDD (k m : ℕ) (st : ExactMOBDDState k m) (bit : Bool) : ExactMOBDDState k m :=
  match st with
  | none => none
  | some (layer, ones) =>
      compactOBDDState (stepOBDD k m (layer, ⟨ones.val, by omega⟩) bit)

theorem compactOBDDState_step {k m : ℕ} (st : OBDDState k m) (bit : Bool) :
    compactOBDDState (stepOBDD k m st bit) = stepExactMOBDD k m (compactOBDDState st) bit := by
  by_cases hc : st.2.val ≤ m
  · have hst : compactOBDDState st = some (st.1, ⟨st.2.val, by omega⟩) := dite_eq_left hc
    rw [hst]
    rfl
  · have hover : st.2.val = m + 1 := by omega
    have hnext : ¬ (stepOBDD k m st bit).2.val ≤ m := by
      cases bit <;> simp [stepOBDD, stepOBDDCount, hover]
    simp [compactOBDDState, hc, hnext, stepExactMOBDD]

/-- Top-to-bottom execution on the actual compact state machine, reading variable `n`
exactly once when moving from layer `n` to layer `n + 1`. -/
def runExactMOBDDPrefix (k m : ℕ) (S : Finset (Fin k)) :
    (n : ℕ) → n ≤ k → ExactMOBDDState k m
  | 0, _ => some (⟨0, Nat.zero_lt_succ k⟩, ⟨0, Nat.zero_lt_succ m⟩)
  | n + 1, hn => stepExactMOBDD k m
      (runExactMOBDDPrefix k m S n (Nat.le_of_succ_le hn)) (decide (⟨n, hn⟩ ∈ S))

theorem runExactMOBDDPrefix_eq (k m : ℕ) (S : Finset (Fin k)) :
    ∀ n hn, runExactMOBDDPrefix k m S n hn = compactOBDDState (runOBDDPrefix k m S n hn)
  | 0, _ => by simp [runExactMOBDDPrefix, runOBDDPrefix, compactOBDDState]
  | n + 1, hn => by
      simp only [runExactMOBDDPrefix, runOBDDPrefix, runExactMOBDDPrefix_eq k m S n,
        compactOBDDState_step]

def evalExactMOBDD (k m : ℕ) (S : Finset (Fin k)) : Bool :=
  match runExactMOBDDPrefix k m S k le_rfl with
  | none => false
  | some (layer, ones) => decide (layer.val = k ∧ ones.val = m)

/-- The compact machine has `(k + 1)(m + 1)` active layer/count nodes and a single
reject sink; allowing one extra accepting terminal gives the requested `+2` bound. -/
theorem evalExactMOBDD_correct_and_node_bound (k m : ℕ) :
    (∀ S : Finset (Fin k), evalExactMOBDD k m S = true ↔ S.card = m) ∧
      Fintype.card (ExactMOBDDState k m) ≤ (k + 1) * (m + 1) + 2 ∧
      ((Finset.univ : Finset (Fin k)).powersetCard m).card = k.choose m := by
  refine ⟨fun S ↦ ?_, ?_, by simp⟩
  · have hi := runOBDDPrefix_invariant k m S k le_rfl
    have hslice : obddPrefixSlice S k = S := by ext x; simp [obddPrefixSlice]
    rw [hslice] at hi
    unfold evalExactMOBDD
    rw [runExactMOBDDPrefix_eq]
    by_cases hc : (runOBDDPrefix k m S k le_rfl).2.val ≤ m
    · simp only [compactOBDDState, hc, ↓reduceDIte, hi.1, true_and, decide_eq_true_eq]
      rw [hi.2]
      omega
    · simp only [compactOBDDState, hc, ↓reduceDIte, Bool.false_eq_true, false_iff]
      rw [hi.2] at hc
      omega
  · simp [ExactMOBDDState]

/-- Sized Boolean arrays used by indexed reconstruction. -/
structure IndexedBoolMarks (n : ℕ) where
  data : Array Bool
  size_eq : data.size = n

def IndexedBoolMarks.read {n : ℕ} (a : IndexedBoolMarks n) (i : Fin n) : Bool :=
  a.data[i.val]'(by rw [a.size_eq]; exact i.isLt)

def IndexedBoolMarks.mark {n : ℕ} (a : IndexedBoolMarks n) (i : Fin n) : IndexedBoolMarks n :=
  ⟨a.data.set i.val true (by rw [a.size_eq]; exact i.isLt), by simpa using a.size_eq⟩

def IndexedBoolMarks.empty (n : ℕ) : IndexedBoolMarks n :=
  ⟨Array.replicate n false, by simp⟩

def IndexedBoolMarks.marked {n : ℕ} (a : IndexedBoolMarks n) : Finset (Fin n) :=
  Finset.univ.filter fun i ↦ a.read i

def IndexedBoolMarks.prefix {n : ℕ} (a : IndexedBoolMarks n) (k : ℕ) : Finset (Fin n) :=
  Finset.univ.filter fun i ↦ i.val < k ∧ a.read i = true

theorem IndexedBoolMarks.read_mark {n : ℕ} (a : IndexedBoolMarks n) (i j : Fin n) :
    (a.mark i).read j = if j = i then true else a.read j := by
  simp [mark, read, Array.getElem_set, Fin.ext_iff, eq_comm]

theorem IndexedBoolMarks.marked_mark {n : ℕ} (a : IndexedBoolMarks n) (i : Fin n) :
    (a.mark i).marked = insert i a.marked := by
  ext j
  simp [marked, read_mark]

theorem IndexedBoolMarks.prefix_mark {n : ℕ} (a : IndexedBoolMarks n) (i : Fin n)
    (k : ℕ) (hi : i.val < k) : (a.mark i).prefix k = insert i (a.prefix k) := by
  ext j
  by_cases hj : j = i <;> simp [IndexedBoolMarks.prefix, read_mark, hj, hi]

theorem IndexedBoolMarks.prefix_succ {n k : ℕ} (hk : k < n) (a : IndexedBoolMarks n) :
    a.prefix (k + 1) = if a.read ⟨k, hk⟩ then insert ⟨k, hk⟩ (a.prefix k) else a.prefix k := by
  ext j
  by_cases hj : j = ⟨k, hk⟩
  · subst j
    cases hread : a.read ⟨k, hk⟩ <;> simp [IndexedBoolMarks.prefix, hread]
  · have hne : j.val ≠ k := fun heq ↦ hj (Fin.ext heq)
    have hlt : j.val ≤ k ↔ j.val < k := by omega
    cases a.read ⟨k, hk⟩ <;> simp [IndexedBoolMarks.prefix, hj, hlt]

/-- Reverse topological sweep with constant-time indexed marks. Each gate uses
one active read and at most two additional array reads/writes. There is no
Finset union, erase, or membership operation inside this loop. -/
def reconstructSweepIndexedArray {M N : ℕ} {Aux : Type*}
    (gates : (g : Fin M) → DAGGate M (Fin N) Aux g)
    (dp : Fin M → DAGDPCell) (forced : IndexedBoolMarks N) :
    (k : ℕ) → k ≤ M → IndexedBoolMarks M → IndexedBoolMarks N → IndexedBoolMarks N
  | 0, _, _, out => out
  | k + 1, hk, active, out =>
      let g : Fin M := ⟨k, hk⟩
      let next := Nat.le_of_succ_le hk
      if active.read g then
        match gates g with
        | .const _ => reconstructSweepIndexedArray gates dp forced k next active out
        | .auxLit _ _ => reconstructSweepIndexedArray gates dp forced k next active out
        | .physLit u pos => reconstructSweepIndexedArray gates dp forced k next active
            (if forced.read u then out else if pos then out.mark u else out)
        | .orGate c₁ c₂ => reconstructSweepIndexedArray gates dp forced k next
            (active.mark (if (dp g).pickRight then c₂.1 else c₁.1)) out
        | .andGate c₁ c₂ => reconstructSweepIndexedArray gates dp forced k next
            ((active.mark c₂.1).mark c₁.1) out
      else reconstructSweepIndexedArray gates dp forced k next active out

theorem reconstructSweepIndexedArray_spec {M N : ℕ} {Aux : Type*}
    (gates : (g : Fin M) → DAGGate M (Fin N) Aux g)
    (dp : Fin M → DAGDPCell) (forced : IndexedBoolMarks N) :
    ∀ k hk (active : IndexedBoolMarks M) (out : IndexedBoolMarks N),
      (reconstructSweepIndexedArray gates dp forced k hk active out).marked =
        out.marked ∪ (active.prefix k).biUnion (dagGateWitness gates dp forced.marked) := by
  intro k
  induction k with
  | zero => intro hk active out; simp [reconstructSweepIndexedArray, IndexedBoolMarks.prefix]
  | succ k ih =>
    intro hk active out
    let g : Fin M := ⟨k, hk⟩
    let W := dagGateWitness gates dp forced.marked
    have split := IndexedBoolMarks.prefix_succ hk active
    by_cases ha : active.read g = true
    · change active.read ⟨k, hk⟩ = true at ha
      rw [ha] at split
      simp only [↓reduceIte] at split
      rw [split, Finset.biUnion_insert]
      simp only [reconstructSweepIndexedArray, ha, ↓reduceIte]
      cases hg : gates g with
      | const b =>
        dsimp only
        have hw : W g = ∅ := by unfold W; rw [dagGateWitness, hg]
        rw [ih]
        change out.marked ∪ (active.prefix k).biUnion W = out.marked ∪ (W g ∪ (active.prefix k).biUnion W)
        rw [hw, Finset.empty_union]
      | auxLit a pos =>
        dsimp only
        have hw : W g = ∅ := by unfold W; rw [dagGateWitness, hg]
        rw [ih]
        change out.marked ∪ (active.prefix k).biUnion W = out.marked ∪ (W g ∪ (active.prefix k).biUnion W)
        rw [hw, Finset.empty_union]
      | physLit u pos =>
        dsimp only
        have hw : W g = if u ∈ forced.marked then ∅ else if pos then {u} else ∅ := by
          unfold W; rw [dagGateWitness, hg]
        rw [ih]
        change (if forced.read u then out else if pos then out.mark u else out).marked ∪
          (active.prefix k).biUnion W = out.marked ∪ (W g ∪ (active.prefix k).biUnion W)
        rw [hw]
        have hmem : u ∈ forced.marked ↔ forced.read u = true := by simp [IndexedBoolMarks.marked]
        by_cases hf : forced.read u = true
        · have hm := hmem.mpr hf
          simp only [hf, hm, ↓reduceIte, Finset.empty_union]
        · have hf0 : forced.read u = false := Bool.eq_false_iff.mpr hf
          have hm : u ∉ forced.marked := fun h ↦ hf (hmem.mp h)
          cases pos <;> simp [hf0, hm, IndexedBoolMarks.marked_mark]
      | orGate c₁ c₂ =>
        dsimp only
        let c : Fin M := if (dp g).pickRight then c₂.1 else c₁.1
        have hc : c.val < k := by unfold c; split_ifs <;> [exact c₂.2; exact c₁.2]
        have hw : W g = W c := by unfold W c; rw [dagGateWitness, hg]; split_ifs <;> rfl
        rw [ih, IndexedBoolMarks.prefix_mark _ c k hc, Finset.biUnion_insert]
        change out.marked ∪ (W c ∪ (active.prefix k).biUnion W) =
          out.marked ∪ (W g ∪ (active.prefix k).biUnion W)
        rw [hw]
      | andGate c₁ c₂ =>
        dsimp only
        have hw : W g = W c₁.1 ∪ W c₂.1 := by unfold W; rw [dagGateWitness, hg]
        rw [ih, IndexedBoolMarks.prefix_mark _ c₁.1 k c₁.2,
          IndexedBoolMarks.prefix_mark _ c₂.1 k c₂.2, Finset.biUnion_insert,
          Finset.biUnion_insert]
        change out.marked ∪ (W c₁.1 ∪ (W c₂.1 ∪ (active.prefix k).biUnion W)) =
          out.marked ∪ (W g ∪ (active.prefix k).biUnion W)
        rw [hw, Finset.union_assoc]
    · have ha0 : active.read g = false := Bool.eq_false_iff.mpr ha
      change active.read ⟨k, hk⟩ = false at ha0
      rw [show active.read ⟨k, hk⟩ = false from ha0] at split
      simp only [Bool.false_eq_true, ↓reduceIte] at split
      simpa only [reconstructSweepIndexedArray, ha0, Bool.false_eq_true, ↓reduceIte, split] using
        ih (Nat.le_of_succ_le hk) active out

/-- Array primitive charge following the same active-mark control flow. A forced
physical gate reads H even when its output bit is false, matching the loop. -/
def reconstructSweepIndexedArrayOps {M N : ℕ} {Aux : Type*}
    (gates : (g : Fin M) → DAGGate M (Fin N) Aux g)
    (dp : Fin M → DAGDPCell) (forced : IndexedBoolMarks N) :
    (k : ℕ) → k ≤ M → IndexedBoolMarks M → ℕ
  | 0, _, _ => 0
  | k + 1, hk, active =>
      let g : Fin M := ⟨k, hk⟩
      let next := Nat.le_of_succ_le hk
      if active.read g then
        match gates g with
        | .const _ | .auxLit _ _ => 1 + reconstructSweepIndexedArrayOps gates dp forced k next active
        | .physLit u pos => 2 + (if forced.read u then 0 else if pos then 1 else 0) +
            reconstructSweepIndexedArrayOps gates dp forced k next active
        | .orGate c₁ c₂ => 3 + reconstructSweepIndexedArrayOps gates dp forced k next
            (active.mark (if (dp g).pickRight then c₂.1 else c₁.1))
        | .andGate c₁ c₂ => 3 + reconstructSweepIndexedArrayOps gates dp forced k next
            ((active.mark c₂.1).mark c₁.1)
      else 1 + reconstructSweepIndexedArrayOps gates dp forced k next active

theorem reconstructSweepIndexedArrayOps_le {M N : ℕ} {Aux : Type*}
    (gates : (g : Fin M) → DAGGate M (Fin N) Aux g)
    (dp : Fin M → DAGDPCell) (forced : IndexedBoolMarks N) :
    ∀ k hk active, reconstructSweepIndexedArrayOps gates dp forced k hk active ≤ 3 * k := by
  intro k
  induction k with
  | zero => intro hk active; simp [reconstructSweepIndexedArrayOps]
  | succ k ih =>
    intro hk active
    by_cases ha : active.read ⟨k, hk⟩ = true
    · simp only [reconstructSweepIndexedArrayOps, ha, ↓reduceIte]
      cases gates ⟨k, hk⟩ with
      | const b => dsimp only; have h := ih (Nat.le_of_succ_le hk) active; omega
      | auxLit a pos => dsimp only; have h := ih (Nat.le_of_succ_le hk) active; omega
      | physLit u pos =>
        dsimp only
        have h := ih (Nat.le_of_succ_le hk) active
        split_ifs <;> omega
      | orGate c₁ c₂ =>
        dsimp only
        have h := ih (Nat.le_of_succ_le hk)
          (active.mark (if (dp ⟨k, hk⟩).pickRight then c₂.1 else c₁.1))
        omega
      | andGate c₁ c₂ =>
        dsimp only
        have h := ih (Nat.le_of_succ_le hk) ((active.mark c₂.1).mark c₁.1)
        omega
    · have ha0 : active.read ⟨k, hk⟩ = false := Bool.eq_false_iff.mpr ha
      simp only [reconstructSweepIndexedArrayOps, ha0, Bool.false_eq_true, ↓reduceIte]
      have h := ih (Nat.le_of_succ_le hk) active
      omega

/-- The forward evaluator also uses indexed forced-H marks at physical gates. -/
noncomputable def evalSingleIndexedDAGGate {M N : ℕ} {Aux : Type*}
    (w : Fin N → ℝ) (forced : IndexedBoolMarks N) {g : Fin M}
    (op : DAGGate M (Fin N) Aux g) (lookup : {c : Fin M // c.val < g.val} → DAGDPCell) :
    DAGDPCell :=
  match op with
  | .physLit u pos => if forced.read u then
      if pos then ⟨some 0, false⟩ else ⟨none, false⟩
    else if pos then ⟨some (w u), false⟩ else ⟨some 0, false⟩
  | .const b => evalSingleDAGGate (AuxVar := Aux) w ∅ (.const b) lookup
  | .auxLit a pos => evalSingleDAGGate (AuxVar := Aux) w ∅ (.auxLit a pos) lookup
  | .orGate c₁ c₂ => evalSingleDAGGate (AuxVar := Aux) w ∅ (.orGate c₁ c₂) lookup
  | .andGate c₁ c₂ => evalSingleDAGGate (AuxVar := Aux) w ∅ (.andGate c₁ c₂) lookup

theorem evalSingleIndexedDAGGate_eq {M N : ℕ} {Aux : Type*}
    (w : Fin N → ℝ) (forced : IndexedBoolMarks N) {g : Fin M}
    (op : DAGGate M (Fin N) Aux g) (lookup : {c : Fin M // c.val < g.val} → DAGDPCell) :
    evalSingleIndexedDAGGate w forced op lookup = evalSingleDAGGate w forced.marked op lookup := by
  cases op with
  | const _ => rfl
  | auxLit _ _ => rfl
  | orGate _ _ => rfl
  | andGate _ _ => rfl
  | physLit _ _ => simp [evalSingleIndexedDAGGate, evalSingleDAGGate, IndexedBoolMarks.marked]

noncomputable def buildIndexedDPArray {M N : ℕ} {Aux : Type*}
    (gates : (g : Fin M) → DAGGate M (Fin N) Aux g)
    (w : Fin N → ℝ) (forced : IndexedBoolMarks N) :
    (k : ℕ) → k ≤ M → {a : Array DAGDPCell // a.size = k}
  | 0, _ => ⟨#[], rfl⟩
  | k + 1, hk =>
      let prev := buildIndexedDPArray gates w forced k (Nat.le_of_succ_le hk)
      let cell := evalSingleIndexedDAGGate w forced (gates ⟨k, hk⟩)
        (fun c ↦ prev.1[c.1.val]'(by rw [prev.2]; exact c.2))
      ⟨prev.1.push cell, by simp [prev.2]⟩

theorem buildIndexedDPArray_eq {M N : ℕ} {Aux : Type*}
    (gates : (g : Fin M) → DAGGate M (Fin N) Aux g)
    (w : Fin N → ℝ) (forced : IndexedBoolMarks N) :
    ∀ k hk, buildIndexedDPArray gates w forced k hk = buildDPArray gates w forced.marked k hk
  | 0, _ => rfl
  | k + 1, hk => by
      simp only [buildIndexedDPArray, buildDPArray, buildIndexedDPArray_eq gates w forced k,
        evalSingleIndexedDAGGate_eq]

/-- Bind the sweep to the existing array-backed forward DP, so winning-pointer
lookup is an actual indexed array read rather than a function lookup chain. -/
noncomputable def reconstructSweepIndexedFromForwardArray {M N : ℕ} {Aux : Type*}
    (gates : (g : Fin M) → DAGGate M (Fin N) Aux g) (w : Fin N → ℝ)
    (forced : IndexedBoolMarks N) (root : Fin M) : IndexedBoolMarks N :=
  let table := buildIndexedDPArray gates w forced M le_rfl
  reconstructSweepIndexedArray gates
    (fun g ↦ table.1[g.val]'(by rw [table.2]; exact g.isLt)) forced M le_rfl
    ((IndexedBoolMarks.empty M).mark root) (IndexedBoolMarks.empty N)

/-- A rooted run returns exactly the winning-pointer witness. Finset conversion
is performed only once, after the array sweep. -/
theorem reconstructSweepIndexedArray_root {M N : ℕ} {Aux : Type*}
    (gates : (g : Fin M) → DAGGate M (Fin N) Aux g) (dp : Fin M → DAGDPCell)
    (forced : IndexedBoolMarks N) (root : Fin M) :
    (reconstructSweepIndexedArray gates dp forced M le_rfl
      ((IndexedBoolMarks.empty M).mark root) (IndexedBoolMarks.empty N)).marked =
        dagGateWitness gates dp forced.marked root := by
  rw [reconstructSweepIndexedArray_spec]
  have he n : (IndexedBoolMarks.empty n).marked = ∅ := by
    ext i; simp [IndexedBoolMarks.empty, IndexedBoolMarks.marked, IndexedBoolMarks.read]
  have hp : ((IndexedBoolMarks.empty M).mark root).prefix M = {root} := by
    rw [IndexedBoolMarks.prefix_mark _ root M root.isLt]
    simp [IndexedBoolMarks.prefix, IndexedBoolMarks.empty, IndexedBoolMarks.read]
  rw [he, hp]
  simp

/-- Array-operation upper charge for forward gate/wire DP, initialization, reverse
sweep and final physical output scan. Forced-H marks are an indexed input. -/
theorem indexed_forward_backward_array_operation_bound {M N : ℕ} {Aux : Type*}
    (gates : (g : Fin M) → DAGGate M (Fin N) Aux g) (dp : Fin M → DAGDPCell)
    (forced : IndexedBoolMarks N) (active : IndexedBoolMarks M) :
    M + (∑ g, (gates g).wireCount) + M + (M + N + 1) +
      reconstructSweepIndexedArrayOps gates dp forced M le_rfl active + N ≤ 8 * M + 2 * N + 1 := by
  have h := dag_gate_and_wire_operation_bound gates
  have hr := reconstructSweepIndexedArrayOps_le gates dp forced M le_rfl active
  omega

/-- Theorem 4B(4) & Counterexample C43(b) Complete Three-Tier Representation Separation
(Vol. I §2.2 Theorem 4B(4) & Vol. III §D.7(4)):
On the `m`-uniform support family `ℱ = powersetCard m J` (`J = Finset.univ : Finset (Fin k)`):
1. **Tier 1 (Exponential/XP Explicit Static `UR` Lower Bound)**: For `1 ≤ ℓ ≤ m ≤ k` and `ε m < ℓ`,
   any explicit `(1 + ε)`-`UR` menu `ℛ ⊆ ℱ` satisfies the Johnson lower bound (Eq. 4.5n);
2. **Tier 2 (Compact `O(k m)` Layered OBDD)**: The explicit deterministic layered OBDD `evalOBDD k m`
   decides `S ∈ ℱ` (`evalOBDD k m S = true ↔ S.card = m`) using `≤ (k + 1) * (m + 2)` reachable states;
3. **Tier 3 (Residual-Weight Ex-Post `OE` Extraction under `C_τ`)**: For ANY known context `V ⊆ J`
   and ANY `τ : ℝ` (`m ≤ |J|`), residual-weight (`w_res u = if u ∈ V then 0 else 1`) minimization
   extracts an explicit `m`-element support `A ∈ J.powersetCard m` achieving the global minimum
   `paramCost 1 τ A V = (max m V.card - V.card) + τ * V.card` across all `B ∈ J.powersetCard m`
   (evaluating to `max m |V|` at `τ = 1`). -/
theorem thm4B_4_three_tier_representation_separation :
    (∀ (k m ℓ : ℕ) (ε : ℝ),
      1 ≤ ℓ → ℓ ≤ m → m ≤ k → 0 ≤ ε → ε * (m : ℝ) < (ℓ : ℝ) →
      ∀ ℛ ⊆ (Finset.univ : Finset (Fin k)).powersetCard m,
        (∀ B ∈ (Finset.univ : Finset (Fin k)).powersetCard m, ∃ A ∈ ℛ,
          ∀ V : Finset (Fin k), V.card ≤ ℓ →
            ((A ∪ V).card : ℝ) ≤ (1 + ε) * ((B ∪ V).card : ℝ)) →
        let r := Nat.floor (ε * (m : ℝ))
        k.choose m ≤ ℛ.card * ∑ i ∈ Finset.range (r + 1), m.choose i * (k - m).choose i) ∧
    (∀ (k m : ℕ),
      (∀ S : Finset (Fin k),
        evalOBDD k m S = true ↔ S ∈ (Finset.univ : Finset (Fin k)).powersetCard m) ∧
      (reachableOBDDStates k m).card ≤ (k + 1) * (m + 2)) ∧
    (∀ {U : Type*} [DecidableEq U] {J V : Finset U} {m : ℕ} (τ : ℝ)
      (_ : m ≤ J.card) (_ : V ⊆ J),
      let w1 : U → ℝ := fun _ ↦ 1
      let w_res : U → ℝ := fun u ↦ if u ∈ V then 0 else 1
      ∃ A ∈ J.powersetCard m,
        setCost w_res A = (((max m V.card - V.card : ℕ) : ℝ)) ∧
        paramCost w1 τ A V = (((max m V.card - V.card : ℕ) : ℝ)) + τ * (V.card : ℝ) ∧
        (∀ B ∈ J.powersetCard m, paramCost w1 τ A V ≤ paramCost w1 τ B V) ∧
        paramCost w1 1 A V = ((max m V.card : ℕ) : ℝ)) := by
  refine ⟨?_, ?_, ?_⟩
  · intro k m ℓ ε hℓ1 hℓm hmk hε0 hεm_lt ℛ hℛ_sub hur
    have hJk : (Finset.univ : Finset (Fin k)).card = k := by simp
    exact thm4B_3_johnson_covering_lower_bound.1 hJk hℓ1 hℓm hmk hε0 hεm_lt ℛ hℛ_sub
      (fun B hB ↦ by
        rcases hur B hB with ⟨A, hA, hdom⟩
        exact ⟨A, hA, fun V _ hVℓ ↦ hdom V hVℓ⟩)
  · intro k m
    rcases evalOBDD_iff_card_eq_and_state_bound k m with ⟨hiff, hst⟩
    refine ⟨fun S ↦ ?_, hst⟩
    rw [hiff, Finset.mem_powersetCard]
    simp [Finset.subset_univ]
  · intro U _ J V m τ hmk hVJ w1 w_res
    rcases thm4B_4_residual_oe_and_c43b_separation.{0, _}.2.1 hmk hVJ with ⟨hlow, ⟨A, hA, hopt_u⟩⟩
    have hres_eq_sdiff : ∀ X : Finset U, setCost w_res X = ((X \ V).card : ℝ) := by
      intro X
      have h1 := thm4B_4_residual_oe_and_c43b_separation.{_, 0}.1 w1 X V
      dsimp only at h1
      have hc1 : ∀ S : Finset U, setCost w1 S = (S.card : ℝ) := fun S ↦ by simp [setCost, w1]
      have hd : Disjoint V (X \ V) := Finset.disjoint_sdiff
      have hu : V ∪ (X \ V) = X ∪ V := by
        ext u; simp only [Finset.mem_union, Finset.mem_sdiff]; by_cases hv : u ∈ V <;> tauto
      have hcard_u : ((X ∪ V).card : ℝ) = (V.card : ℝ) + ((X \ V).card : ℝ) := by
        have hc := Finset.card_union_of_disjoint hd
        rw [hu] at hc
        exact_mod_cast hc
      change setCost w_res X = _
      rw [hc1, hc1] at h1
      linarith
    have hV_le_max : V.card ≤ max m V.card := le_max_right m V.card
    have hA_sdiff_card : (A \ V).card = max m V.card - V.card := by
      have hd : Disjoint V (A \ V) := Finset.disjoint_sdiff
      have hu : V ∪ (A \ V) = A ∪ V := by
        ext u; simp only [Finset.mem_union, Finset.mem_sdiff]; by_cases hv : u ∈ V <;> tauto
      have hc := Finset.card_union_of_disjoint hd
      rw [hu, hopt_u] at hc
      omega
    have hA_wres : setCost w_res A = (((max m V.card - V.card : ℕ) : ℝ)) := by
      rw [hres_eq_sdiff A, hA_sdiff_card]
    have hparam_eq : ∀ X : Finset U,
        paramCost w1 τ X V = setCost w_res X + τ * (V.card : ℝ) := by
      intro X
      unfold paramCost
      have hc1 : ∀ S : Finset U, setCost w1 S = (S.card : ℝ) := fun S ↦ by simp [setCost, w1]
      rw [hc1, hc1, hres_eq_sdiff X]
    refine ⟨A, hA, hA_wres, ?_, ?_, ?_⟩
    · rw [hparam_eq A, hA_wres]
    · intro B hB
      rw [hparam_eq A, hparam_eq B, hA_wres]
      have hB_ge := hlow B hB
      have hd : Disjoint V (B \ V) := Finset.disjoint_sdiff
      have hu : V ∪ (B \ V) = B ∪ V := by
        ext u; simp only [Finset.mem_union, Finset.mem_sdiff]; by_cases hv : u ∈ V <;> tauto
      have hc := Finset.card_union_of_disjoint hd
      rw [hu] at hc
      have hBsdiff_ge : max m V.card - V.card ≤ (B \ V).card := by omega
      have hBsdiff_real : (((max m V.card - V.card : ℕ) : ℝ)) ≤ ((B \ V).card : ℝ) := by
        exact_mod_cast hBsdiff_ge
      rw [hres_eq_sdiff B]
      linarith
    · unfold paramCost
      have hc1 : ∀ S : Finset U, setCost w1 S = (S.card : ℝ) := fun S ↦ by simp [setCost, w1]
      rw [hc1, hc1, hA_sdiff_card, one_mul, Nat.cast_sub hV_le_max]
      ring

/-- Only layers strictly before the terminal layer are decision nodes. -/
abbrev ExactMOBDDNonterminal (k m : ℕ) := Fin k × Fin (m + 1)

/-- Two shared sinks: `true` accepts and `false` rejects. -/
abbrev ExactMOBDDTerminal := Bool

theorem exactMOBDD_nonterminal_and_terminal_card (k m : ℕ) :
    Fintype.card (ExactMOBDDNonterminal k m) = k * (m + 1) ∧
      Fintype.card ExactMOBDDTerminal = 2 := by simp [ExactMOBDDNonterminal, ExactMOBDDTerminal]

def terminalizeExactMOBDD {k m : ℕ} :
    ExactMOBDDState k m → ExactMOBDDNonterminal k m ⊕ ExactMOBDDTerminal
  | none => .inr false
  | some (layer, ones) => if h : layer.val < k then
      .inl (⟨layer.val, h⟩, ones) else .inr (decide (ones.val = m))

/-- Actual compact graph transition: decision nodes have two outgoing edges,
and terminal sinks are absorbing. There are no layer-`k` decision nodes. -/
def stepNonterminalExactMOBDD {k m : ℕ}
    (st : ExactMOBDDNonterminal k m ⊕ ExactMOBDDTerminal) (bit : Bool) :
    ExactMOBDDNonterminal k m ⊕ ExactMOBDDTerminal :=
  match st with
  | .inr b => .inr b
  | .inl (layer, ones) => terminalizeExactMOBDD
      (stepExactMOBDD k m (some (⟨layer.val, by omega⟩, ones)) bit)

def runNonterminalExactMOBDDPrefix (k m : ℕ) (S : Finset (Fin k)) :
    (n : ℕ) → n ≤ k → ExactMOBDDNonterminal k m ⊕ ExactMOBDDTerminal
  | 0, _ => terminalizeExactMOBDD
      (some (⟨0, Nat.zero_lt_succ k⟩, ⟨0, Nat.zero_lt_succ m⟩))
  | n + 1, hn => stepNonterminalExactMOBDD
      (runNonterminalExactMOBDDPrefix k m S n (Nat.le_of_succ_le hn))
      (decide (⟨n, hn⟩ ∈ S))

theorem runNonterminalExactMOBDDPrefix_eq (k m : ℕ) (S : Finset (Fin k)) :
    ∀ n hn, runNonterminalExactMOBDDPrefix k m S n hn =
      terminalizeExactMOBDD (runExactMOBDDPrefix k m S n hn)
  | 0, _ => rfl
  | n + 1, hn => by
      rw [runNonterminalExactMOBDDPrefix, runNonterminalExactMOBDDPrefix_eq k m S n,
        runExactMOBDDPrefix]
      have hstate := runOBDDPrefix_invariant k m S n (Nat.le_of_succ_le hn)
      rw [runExactMOBDDPrefix_eq]
      by_cases hc : (runOBDDPrefix k m S n (Nat.le_of_succ_le hn)).2.val ≤ m
      · simp only [compactOBDDState, hc, ↓reduceDIte]
        have hl : (runOBDDPrefix k m S n (Nat.le_of_succ_le hn)).1.val < k := by omega
        simp [terminalizeExactMOBDD, hl, stepNonterminalExactMOBDD]
      · simp [compactOBDDState, hc, terminalizeExactMOBDD, stepNonterminalExactMOBDD,
          stepExactMOBDD]

def evalNonterminalExactMOBDD (k m : ℕ) (S : Finset (Fin k)) : Bool :=
  match runNonterminalExactMOBDDPrefix k m S k le_rfl with
  | .inl _ => false
  | .inr b => b

theorem evalNonterminalExactMOBDD_eq (k m : ℕ) (S : Finset (Fin k)) :
    evalNonterminalExactMOBDD k m S = evalExactMOBDD k m S := by
  unfold evalNonterminalExactMOBDD evalExactMOBDD
  rw [runNonterminalExactMOBDDPrefix_eq, runExactMOBDDPrefix_eq]
  have hl := (runOBDDPrefix_invariant k m S k le_rfl).1
  by_cases hc : (runOBDDPrefix k m S k le_rfl).2.val ≤ m
  · simp [compactOBDDState, hc, terminalizeExactMOBDD, hl]
  · simp [compactOBDDState, hc, terminalizeExactMOBDD]

/-- Three-tier separation with the exact decision-node carrier in Tier 2. -/
theorem thm4B_4_nonterminal_obdd_three_tier_separation :
    (∀ (k m ℓ : ℕ) (ε : ℝ),
      1 ≤ ℓ → ℓ ≤ m → m ≤ k → 0 ≤ ε → ε * (m : ℝ) < (ℓ : ℝ) →
      ∀ ℛ ⊆ (Finset.univ : Finset (Fin k)).powersetCard m,
        (∀ B ∈ (Finset.univ : Finset (Fin k)).powersetCard m, ∃ A ∈ ℛ,
          ∀ V : Finset (Fin k), V.card ≤ ℓ →
            ((A ∪ V).card : ℝ) ≤ (1 + ε) * ((B ∪ V).card : ℝ)) →
        let r := Nat.floor (ε * (m : ℝ))
        k.choose m ≤ ℛ.card * ∑ i ∈ Finset.range (r + 1), m.choose i * (k - m).choose i) ∧
    (∀ k m, Fintype.card (ExactMOBDDNonterminal k m) = k * (m + 1) ∧
      Fintype.card ExactMOBDDTerminal = 2 ∧
      ∀ S : Finset (Fin k), evalNonterminalExactMOBDD k m S = true ↔ S.card = m) ∧
    (∀ {U : Type*} [DecidableEq U] {J V : Finset U} {m : ℕ} (τ : ℝ)
      (_ : m ≤ J.card) (_ : V ⊆ J),
      ∃ A ∈ J.powersetCard m, ∀ B ∈ J.powersetCard m,
        paramCost (fun _ ↦ (1 : ℝ)) τ A V ≤ paramCost (fun _ ↦ (1 : ℝ)) τ B V) := by
  refine ⟨thm4B_4_three_tier_representation_separation.{0}.1, ?_, ?_⟩
  · intro k m
    exact ⟨(exactMOBDD_nonterminal_and_terminal_card k m).1,
      (exactMOBDD_nonterminal_and_terminal_card k m).2, fun S ↦ by
        rw [evalNonterminalExactMOBDD_eq]
        exact (evalExactMOBDD_correct_and_node_bound k m).1 S⟩
  · intro U _ J V m τ hm hV
    obtain ⟨A, hA, _, _, hopt, _⟩ :=
      thm4B_4_three_tier_representation_separation.2.2 τ hm hV
    exact ⟨A, hA, hopt⟩

end JohnsonAndSeparation

end AlayaFormal.SharedCost

end
