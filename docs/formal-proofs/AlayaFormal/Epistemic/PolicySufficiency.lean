module

public import AlayaFormal.Epistemic.GaloisBelnap
public import Mathlib.Data.Finset.Card
public import Mathlib.Data.Finset.Powerset
public import Mathlib.Data.Fintype.Card
public import Mathlib.Data.Fintype.BigOperators
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Fintype.Prod
public import Mathlib.Algebra.BigOperators.Group.Finset.Basic
public import Mathlib.Analysis.SpecialFunctions.Log.Basic
public import Mathlib.Tactic.Ring
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.FieldSimp

@[expose] public section

/-!
# Policy-Independent Evidential Sufficiency and Terminal Verification Cost Separations

Formalizes Volume I §1.4–§1.5 and Volume III §I.2 (§B.1–§B.2):
- **Theorem 1(1)**: Policy-independent soundness `π ⁻¹' {D} ⊆ Ω_ev(D)`, sufficiency-to-signal
  implication, Counterexample C18, and 3-way fiber coincidence equivalence.
- **Theorem 1(2a)**: Coordinate-literal model `1` vs `n` separation with explicit
  payload-to-observed-literals projection `payloadLits : Payload → Finset (CoordLiteral n)` and
  general sequential literal-reading decision trees `SeqLiteralTree` (non-repeating paths stopping
  at certified leaves at depth `r*(ω) ≤ h`, contrasted with the unconditional parity subcube
  partition lower bound forcing full cost `n` on at least one positive world `ω⁺ ≠ 0^n`).
- **Theorem 1(2b)**: Two-source block equality `1`-bit signal vs `hB`-bit rectangular evidence
  lower bound across arbitrary binary payload encodings (`List Bool`).
- **§1.5 & Counterexample C15**: Pairwise disagreement separation equivalence, XOR completion
  non-submodularity, exact uniform-prior conditional probabilities `P(Y = 1 | X₁ = b) = 1/2`, and
  exact Shannon entropy / mutual information separation `H(Y) - H(Y | X₁) = 0` bits (single step)
  vs. `H(Y) - H(Y | X₁, X₂) = 1` bit (two steps).
-/

namespace AlayaFormal.Epistemic

open scoped BigOperators

section Theorem1Part1

variable {Ω D Y : Type*}

/-- Adaptive policy `π : Ω → D` is evidence-faithful wrt `Ω_ev : D → Set Ω` if `∀ ω, ω ∈ Ω_ev(π ω)`. -/
def EvidenceFaithful (Ω_ev : D → Set Ω) (π : Ω → D) : Prop :=
  ∀ ω : Ω, ω ∈ Ω_ev (π ω)

/-- Payload `d` is ex-post evidentially sufficient for query `A_q : Ω → Y` (Vol. I Def 2.1). -/
def ExPostSufficient (Ω_ev : D → Set Ω) (A_q : Ω → Y) (d : D) : Prop :=
  (Ω_ev d).Nonempty ∧ (A_q '' Ω_ev d).Subsingleton

/-- Theorem 1(1a): Every reachable payload under a faithful policy has a nonempty signal fiber
contained in its ex-post evidence domain `∅ ≠ π ⁻¹' {d} ⊆ Ω_ev(d)`. -/
theorem thm1_signal_fiber_subset_evDomain {Ω_ev : D → Set Ω} {π : Ω → D}
    (hfaith : EvidenceFaithful Ω_ev π) {d : D} (hd : d ∈ Set.range π) :
    (π ⁻¹' {d}).Nonempty ∧ π ⁻¹' {d} ⊆ Ω_ev d := by
  rcases hd with ⟨ω₀, rfl⟩
  refine ⟨⟨ω₀, rfl⟩, fun ω hω ↦ ?_⟩
  have heq : π ω = π ω₀ := hω
  rw [← heq]
  exact hfaith ω

/-- Theorem 1(1b): Ex-post evidential sufficiency implies signal-fiber uniqueness and identifies
the true answer `A_q '' Ω_ev(π ω) = {A_q ω}`. -/
theorem thm1_exPostSufficient_implies_signalUnique {Ω_ev : D → Set Ω} {A_q : Ω → Y} {π : Ω → D}
    (hfaith : EvidenceFaithful Ω_ev π)
    (hsuff : ∀ d ∈ Set.range π, ExPostSufficient Ω_ev A_q d) :
    (∀ d ∈ Set.range π, (A_q '' (π ⁻¹' {d})).Subsingleton) ∧
      (∀ ω : Ω, A_q '' Ω_ev (π ω) = {A_q ω}) := by
  refine ⟨fun d hd ↦ ?_, fun ω ↦ ?_⟩
  · have hsub := (thm1_signal_fiber_subset_evDomain hfaith hd).2
    exact (hsuff d hd).2.anti (Set.image_mono hsub)
  · have hsub_sing := (hsuff (π ω) ⟨ω, rfl⟩).2
    refine Set.Subset.antisymm ?_ ?_
    · rintro _ ⟨ω', hω', rfl⟩
      exact Set.mem_singleton_iff.mpr (hsub_sing ⟨ω', hω', rfl⟩ ⟨ω, hfaith ω, rfl⟩)
    · rw [Set.singleton_subset_iff]
      exact ⟨ω, hfaith ω, rfl⟩

/-- Counterexample C18: Signal-fiber uniqueness does NOT imply ex-post evidential sufficiency. -/
theorem c18_signalUnique_not_exPostSufficient :
    let Ω_ev : Bool → Set Bool := fun _ ↦ Set.univ
    let π : Bool → Bool := id
    EvidenceFaithful Ω_ev π ∧
      (∀ d ∈ Set.range π, (id '' (π ⁻¹' {d})).Subsingleton) ∧
      ∀ d ∈ Set.range π, ¬ ExPostSufficient Ω_ev id d := by
  refine ⟨fun _ ↦ trivial, ?_, ?_⟩
  · rintro d ⟨b, rfl⟩
    simp [Set.preimage_id]
  · rintro d _ ⟨_, hsub⟩
    have : false = true := hsub ⟨false, trivial, rfl⟩ ⟨true, trivial, rfl⟩
    exact Bool.noConfusion this

/-- Theorem 1(1c): Three-way equivalence for fiber coincidence `π ⁻¹' {d} = Ω_ev(d)` (Vol. III §B.1). -/
theorem thm1_fiber_coincidence_iff {Ω_ev : D → Set Ω} {π : Ω → D}
    (hfaith : EvidenceFaithful Ω_ev π) :
    ((∀ d ∈ Set.range π, π ⁻¹' {d} = Ω_ev d) ↔
      (∀ d₁ ∈ Set.range π, ∀ d₂ ∈ Set.range π, d₁ ≠ d₂ → Disjoint (Ω_ev d₁) (Ω_ev d₂))) ∧
    ((∀ d₁ ∈ Set.range π, ∀ d₂ ∈ Set.range π, d₁ ≠ d₂ → Disjoint (Ω_ev d₁) (Ω_ev d₂)) ↔
      (∀ ω ω' : Ω, ω' ∈ Ω_ev (π ω) → π ω' = π ω)) := by
  refine ⟨⟨?_, ?_⟩, ⟨?_, ?_⟩⟩
  · intro hcoinc d₁ hd₁ d₂ hd₂ hne
    rw [← hcoinc d₁ hd₁, ← hcoinc d₂ hd₂, Set.disjoint_left]
    intro ω h₁ h₂
    exact hne (h₁.symm.trans h₂)
  · intro hdisj d hd
    refine Set.Subset.antisymm (thm1_signal_fiber_subset_evDomain hfaith hd).2 ?_
    intro ω' hω'
    change π ω' = d
    by_contra hne
    exact Set.disjoint_left.mp (hdisj (π ω') ⟨ω', rfl⟩ d hd hne) (hfaith ω') hω'
  · intro hdisj ω ω' hω'
    by_contra hne
    exact Set.disjoint_left.mp (hdisj (π ω') ⟨ω', rfl⟩ (π ω) ⟨ω, rfl⟩ hne) (hfaith ω') hω'
  · rintro hclosed _ ⟨ω₁, rfl⟩ _ ⟨ω₂, rfl⟩ hne
    rw [Set.disjoint_left]
    intro ω' h₁ h₂
    exact hne ((hclosed ω₁ ω' h₁).symm.trans (hclosed ω₂ ω' h₂))

end Theorem1Part1

section Theorem1Part2a

/-- Observed coordinate literal `(coord, bit)` over `{0, 1}^n`. -/
abbrev CoordLiteral (n : ℕ) := Fin n × Bool

/-- Subcube evidence domain induced by a finite set of coordinate literals `L ⊆ Fin h × Bool`. -/
def subcube {h : ℕ} (L : Finset (Fin h × Bool)) : Set (Fin h → Bool) :=
  {ω | ∀ p ∈ L, ω p.1 = p.2}

/-- Finite subcube `Finset` of `{0,1}^h` induced by literal set `L`. -/
def subcubeFinset {h : ℕ} (L : Finset (Fin h × Bool)) : Finset (Fin h → Bool) :=
  Finset.univ.filter fun ω ↦ ∀ p ∈ L, ω p.1 = p.2

/-- Existential OR query `A_q(ω) = ⋁_{i=1}^h ω_i`. -/
def orQuery {h : ℕ} (ω : Fin h → Bool) : Bool :=
  decide (∃ i : Fin h, ω i = true)

/-- Positive world set `A_q⁻¹(1) = {0,1}^h \ {0^h}`. -/
def posWorlds (h : ℕ) : Finset (Fin h → Bool) :=
  Finset.univ.filter fun ω ↦ orQuery ω = true

/-- Any subcube fixing fewer than `h` literals leaves at least one coordinate unconstrained,
so flipping that coordinate partitions the subcube into two equal-size halves (`2 ∣ card`). -/
theorem even_card_subcubeFinset_of_lt {h : ℕ} (L : Finset (Fin h × Bool)) (hlt : L.card < h) :
    2 ∣ (subcubeFinset L).card := by
  have h_coords_lt : (L.image Prod.fst).card < (Finset.univ : Finset (Fin h)).card := by
    rw [Finset.card_univ, Fintype.card_fin]
    exact lt_of_le_of_lt Finset.card_image_le hlt
  have hex_free : ∃ i₀ : Fin h, i₀ ∉ L.image Prod.fst := by
    by_contra hall
    have hsub : (Finset.univ : Finset (Fin h)) ⊆ L.image Prod.fst := fun i _ ↦
      Classical.byContradiction fun hni ↦ hall ⟨i, hni⟩
    exact not_le_of_gt h_coords_lt (Finset.card_le_card hsub)
  rcases hex_free with ⟨i₀, hi₀⟩
  have hnot_in_L : ∀ b : Bool, (i₀, b) ∉ L := fun b hb ↦
    hi₀ (Finset.mem_image.mpr ⟨(i₀, b), hb, rfl⟩)
  let S₀ := (subcubeFinset L).filter fun ω ↦ ω i₀ = false
  let S₁ := (subcubeFinset L).filter fun ω ↦ ω i₀ = true
  have hunion : subcubeFinset L = S₀ ∪ S₁ := by
    ext ω
    simp only [S₀, S₁, Finset.mem_union, Finset.mem_filter]
    cases hω : ω i₀ <;> simp
  have hdisj : Disjoint S₀ S₁ := by
    rw [Finset.disjoint_left]
    intro ω h₀ h₁
    simp only [S₀, S₁, Finset.mem_filter] at h₀ h₁
    exact Bool.noConfusion (h₀.2.symm.trans h₁.2)
  have hbij : S₀.card = S₁.card := by
    refine Finset.card_bij (fun ω _ ↦ Function.update ω i₀ true) ?_ ?_ ?_
    · intro ω hω
      simp only [S₀, S₁, subcubeFinset, Finset.mem_filter, Finset.mem_univ, true_and] at hω ⊢
      refine ⟨fun p hp ↦ ?_, Function.update_self i₀ true ω⟩
      have hne : p.1 ≠ i₀ := fun heq ↦ hnot_in_L p.2 (heq ▸ hp)
      rw [Function.update_of_ne hne]
      exact hω.1 p hp
    · intro ω₁ hω₁ ω₂ hω₂ heq
      simp only [S₀, Finset.mem_filter] at hω₁ hω₂
      funext j
      by_cases hj : j = i₀
      · subst hj; exact hω₁.2.trans hω₂.2.symm
      · have := congrFun heq j
        simpa [Function.update_of_ne hj] using this
    · intro ω' hω'
      simp only [S₁, S₀, subcubeFinset, Finset.mem_filter, Finset.mem_univ, true_and] at hω' ⊢
      refine ⟨Function.update ω' i₀ false, ⟨fun p hp ↦ ?_, Function.update_self i₀ false ω'⟩, ?_⟩
      · have hne : p.1 ≠ i₀ := fun heq ↦ hnot_in_L p.2 (heq ▸ hp)
        rw [Function.update_of_ne hne]
        exact hω'.1 p hp
      · funext j
        by_cases hj : j = i₀
        · subst hj; simp [hω'.2]
        · simp [Function.update_of_ne hj]
  rw [hunion, Finset.card_union_of_disjoint hdisj, ← hbij, ← two_mul]
  exact dvd_mul_right 2 S₀.card

private theorem dvd_finset_sum_two {α : Type*} (s : Finset α) (f : α → ℕ)
    (h : ∀ x ∈ s, 2 ∣ f x) : 2 ∣ ∑ x ∈ s, f x := by
  classical
  induction s using Finset.induction_on with
  | empty => simp
  | insert a s ha ih =>
    rw [Finset.sum_insert ha]
    exact Nat.dvd_add (h a (Finset.mem_insert_self a s))
      (ih fun x hx ↦ h x (Finset.mem_insert_of_mem hx))

/-- For `h ≥ 1`, `|A_q⁻¹(1)| = 2^h - 1` is odd (`¬ 2 ∣ card`). -/
theorem odd_card_posWorlds {h : ℕ} (hh : 1 ≤ h) :
    (posWorlds h).card = 2 ^ h - 1 ∧ ¬ (2 ∣ (posWorlds h).card) := by
  let z₀ : Fin h → Bool := fun _ ↦ false
  have hz₀_not : z₀ ∉ posWorlds h := by simp [posWorlds, orQuery, z₀]
  have hins : insert z₀ (posWorlds h) = Finset.univ := by
    ext ω
    simp only [Finset.mem_insert, posWorlds, Finset.mem_filter, Finset.mem_univ, true_and, orQuery,
      decide_eq_true_eq]
    by_cases hex : ∃ i, ω i = true
    · exact ⟨fun _ ↦ trivial, fun _ ↦ Or.inr hex⟩
    · have hω : ω = z₀ := by
        funext i
        cases h : ω i
        · rfl
        · exfalso; exact hex ⟨i, h⟩
      exact ⟨fun _ ↦ trivial, fun _ ↦ Or.inl hω⟩
  have hsum : (posWorlds h).card + 1 = 2 ^ h := by
    have hc := congrArg Finset.card hins
    rw [Finset.card_insert_of_notMem hz₀_not, Finset.card_univ] at hc
    have hpi : Fintype.card (Fin h → Bool) = 2 ^ h := by simp
    omega
  obtain ⟨k, rfl⟩ : ∃ k, h = k + 1 := ⟨h - 1, by omega⟩
  have hpow : 2 ^ (k + 1) = 2 * 2 ^ k := by ring
  refine ⟨by omega, ?_⟩
  rintro ⟨m, hm⟩
  omega

/-- Theorem 1(2a), Unconditional Parity Lower Bound (Vol. I §1.4 & Vol. III §B.2(1)):
Any deterministic faithful policy achieving ex-post sufficiency and fiber coincidence
`π ⁻¹' {L} = subcube L` must pay `≥ h` literals on `0^h` AND `≥ h` literals on at least one
positive world `ω⁺` (`orQuery ω⁺ = true`). -/
theorem thm1_coord_literal_parity_lower_bound {h : ℕ} (hh : 1 ≤ h)
    (π : (Fin h → Bool) → Finset (Fin h × Bool))
    (hfaith : EvidenceFaithful subcube π)
    (hsuff : ∀ L ∈ Set.range π, ExPostSufficient subcube orQuery L)
    (hcoinc : ∀ L ∈ Set.range π, π ⁻¹' {L} = subcube L) :
    h ≤ (π (fun _ ↦ false)).card ∧
      ∃ ω_pos : Fin h → Bool, orQuery ω_pos = true ∧ h ≤ (π ω_pos).card := by
  let z₀ : Fin h → Bool := fun _ ↦ false
  have hz₀_card : h ≤ (π z₀).card := by
    have hsub : Finset.univ.image (fun i : Fin h ↦ (i, false)) ⊆ π z₀ := by
      intro p hp
      rcases Finset.mem_image.mp hp with ⟨i, _, rfl⟩
      by_contra hnot
      let ω₁ : Fin h → Bool := Function.update z₀ i true
      have hω₁_mem : ω₁ ∈ subcube (π z₀) := by
        intro q hq
        by_cases hqi : q.1 = i
        · subst hqi
          have hq2 : q.2 = false := by
            have := hfaith z₀ q hq
            simpa [z₀] using this.symm
          exfalso; exact hnot (by rcases q with ⟨_, _⟩; simp_all)
        · change Function.update z₀ i true q.1 = q.2
          rw [Function.update_of_ne hqi]
          exact hfaith z₀ q hq
      have hsame := (hsuff (π z₀) ⟨z₀, rfl⟩).2 ⟨ω₁, hω₁_mem, rfl⟩ ⟨z₀, hfaith z₀, rfl⟩
      have hor₁ : orQuery ω₁ = true :=
        decide_eq_true ⟨i, Function.update_self i true z₀⟩
      have hor₀ : orQuery z₀ = false := by simp [orQuery, z₀]
      exact Bool.noConfusion (hor₁.symm.trans (hsame.trans hor₀))
    have h_inj : Set.InjOn (fun i : Fin h ↦ (i, false)) ↑(Finset.univ : Finset (Fin h)) :=
      fun _ _ _ _ h ↦ (Prod.mk.inj h).1
    have hcard_img := Finset.card_image_of_injOn h_inj
    rw [Finset.card_univ, Fintype.card_fin] at hcard_img
    have hle := Finset.card_le_card hsub
    omega
  refine ⟨hz₀_card, ?_⟩
  by_contra hno_pos
  have hall_lt : ∀ ω, orQuery ω = true → (π ω).card < h := fun ω hω ↦
    Nat.lt_of_not_ge fun hge ↦ hno_pos ⟨ω, hω, hge⟩
  let posPayloads : Finset (Finset (Fin h × Bool)) := (posWorlds h).image π
  have hbiUnion : posWorlds h = posPayloads.biUnion subcubeFinset := by
    ext ω
    simp only [posPayloads, Finset.mem_biUnion, Finset.mem_image]
    constructor
    · intro hω
      exact ⟨π ω, ⟨ω, hω, rfl⟩, Finset.mem_filter.mpr ⟨Finset.mem_univ ω, hfaith ω⟩⟩
    · rintro ⟨L, ⟨ω₀, hω₀, rfl⟩, hωL⟩
      have hω_sub : ω ∈ subcube (π ω₀) := (Finset.mem_filter.mp hωL).2
      have hsuff₀ := (hsuff (π ω₀) ⟨ω₀, rfl⟩).2 ⟨ω, hω_sub, rfl⟩ ⟨ω₀, hfaith ω₀, rfl⟩
      have hor₀ : orQuery ω₀ = true := (Finset.mem_filter.mp hω₀).2
      exact Finset.mem_filter.mpr ⟨Finset.mem_univ ω, hsuff₀.trans hor₀⟩
  have hpdisj : (posPayloads : Set (Finset (Fin h × Bool))).PairwiseDisjoint subcubeFinset := by
    intro L₁ hL₁ L₂ hL₂ hne
    rcases Finset.mem_image.mp (Finset.mem_coe.mp hL₁) with ⟨ω₁, _, rfl⟩
    rcases Finset.mem_image.mp (Finset.mem_coe.mp hL₂) with ⟨ω₂, _, rfl⟩
    change Disjoint (subcubeFinset (π ω₁)) (subcubeFinset (π ω₂))
    rw [Finset.disjoint_left]
    intro ω h₁ h₂
    have hm₁ : π ω = π ω₁ := by
      have : ω ∈ π ⁻¹' {π ω₁} := by rw [hcoinc (π ω₁) ⟨ω₁, rfl⟩]; exact (Finset.mem_filter.mp h₁).2
      exact this
    have hm₂ : π ω = π ω₂ := by
      have : ω ∈ π ⁻¹' {π ω₂} := by rw [hcoinc (π ω₂) ⟨ω₂, rfl⟩]; exact (Finset.mem_filter.mp h₂).2
      exact this
    exact hne (hm₁.symm.trans hm₂)
  have hcard_eq : (posWorlds h).card = ∑ L ∈ posPayloads, (subcubeFinset L).card := by
    conv_lhs => rw [hbiUnion]
    exact Finset.card_biUnion hpdisj
  have hdvd_sum : 2 ∣ ∑ L ∈ posPayloads, (subcubeFinset L).card := by
    refine dvd_finset_sum_two posPayloads _ fun L hL ↦ ?_
    rcases Finset.mem_image.mp hL with ⟨ω, hω, rfl⟩
    exact even_card_subcubeFinset_of_lt (π ω) (hall_lt ω (Finset.mem_filter.mp hω).2)
  rw [← hcard_eq] at hdvd_sum
  exact (odd_card_posWorlds hh).2 hdvd_sum

/-- Parity lower bound lifted to an arbitrary `Payload` syntax equipped with an explicit
payload-to-observed-literals projection `payloadLits : Payload → Finset (CoordLiteral n)`. -/
theorem thm1_payloadLits_parity_lower_bound {n : ℕ} {Payload : Type*} (hn : 1 ≤ n)
    (payloadLits : Payload → Finset (CoordLiteral n))
    (π : (Fin n → Bool) → Payload)
    (hfaith : EvidenceFaithful (fun d ↦ subcube (payloadLits d)) π)
    (hsuff : ∀ d ∈ Set.range π, ExPostSufficient (fun d ↦ subcube (payloadLits d)) orQuery d)
    (hcoinc : ∀ d ∈ Set.range π, π ⁻¹' {d} = subcube (payloadLits d)) :
    n ≤ (payloadLits (π (fun _ ↦ false))).card ∧
      ∃ ω_pos : Fin n → Bool, orQuery ω_pos = true ∧ n ≤ (payloadLits (π ω_pos)).card := by
  let πL : (Fin n → Bool) → Finset (CoordLiteral n) := fun ω ↦ payloadLits (π ω)
  have hfaithL : EvidenceFaithful subcube πL := fun ω ↦ hfaith ω
  have hsuffL : ∀ L ∈ Set.range πL, ExPostSufficient subcube orQuery L := by
    rintro _ ⟨ω₀, rfl⟩
    exact hsuff (π ω₀) ⟨ω₀, rfl⟩
  have hcoincL : ∀ L ∈ Set.range πL, πL ⁻¹' {L} = subcube L := by
    rintro _ ⟨ω₀, rfl⟩
    refine Set.Subset.antisymm ?_ ?_
    · intro ω hω
      have heq : payloadLits (π ω) = payloadLits (π ω₀) := hω
      change ω ∈ subcube (payloadLits (π ω₀))
      rw [← heq]
      exact hfaith ω
    · intro ω hω
      have hπ : π ω = π ω₀ := by
        have : ω ∈ π ⁻¹' {π ω₀} := by
          rw [hcoinc (π ω₀) ⟨ω₀, rfl⟩]
          exact hω
        exact this
      exact congrArg payloadLits hπ
  exact thm1_coord_literal_parity_lower_bound hn πL hfaithL hsuffL hcoincL

/-! ### General Sequential Literal-Reading Decision Trees with `payloadLits` -/

/-- General sequential coordinate-reading decision tree over `{0, 1}^n` emitting `Payload` leaves. -/
inductive SeqLiteralTree (n : ℕ) (Payload : Type*) : Type _
  | leaf (payload : Payload) : SeqLiteralTree n Payload
  | branch (coord : Fin n) (onFalse onTrue : SeqLiteralTree n Payload) :
      SeqLiteralTree n Payload

/-- Payload emitted when executing sequential decision tree `T` on world `ω`. -/
def SeqLiteralTree.eval {n : ℕ} {Payload : Type*} (T : SeqLiteralTree n Payload)
    (ω : Fin n → Bool) : Payload :=
  match T with
  | .leaf d => d
  | .branch i f t => if ω i then t.eval ω else f.eval ω

/-- Exact root-to-leaf list of coordinate literals observed along `T` on world `ω`. -/
def SeqLiteralTree.observedPath {n : ℕ} {Payload : Type*} (T : SeqLiteralTree n Payload)
    (ω : Fin n → Bool) : List (CoordLiteral n) :=
  match T with
  | .leaf _ => []
  | .branch i f t => (i, ω i) :: (if ω i then t.observedPath ω else f.observedPath ω)

/-- Stopping depth `r*(ω)` (number of sequential coordinate probes before hitting a leaf). -/
def SeqLiteralTree.stoppingDepth {n : ℕ} {Payload : Type*} (T : SeqLiteralTree n Payload)
    (ω : Fin n → Bool) : ℕ :=
  (T.observedPath ω).length

/-- Worst-case height of sequential decision tree `T`. -/
def SeqLiteralTree.height {n : ℕ} {Payload : Type*} : SeqLiteralTree n Payload → ℕ
  | .leaf _ => 0
  | .branch _ f t => 1 + max f.height t.height

/-- Non-repeating coordinate-probe invariant (`seen` tracks already-probed coordinates). -/
def SeqLiteralTree.NonRepeating {n : ℕ} {Payload : Type*} :
    SeqLiteralTree n Payload → Finset (Fin n) → Prop
  | .leaf _, _ => True
  | .branch i f t, seen =>
      i ∉ seen ∧ f.NonRepeating (insert i seen) ∧ t.NonRepeating (insert i seen)

/-- Observed-literal soundness wrt `payloadLits : Payload → Finset (CoordLiteral n)`:
every literal exposed by `payloadLits` at a reached leaf was actually observed along `observedPath`. -/
def SeqLiteralTree.ObservedSound {n : ℕ} {Payload : Type*}
    (payloadLits : Payload → Finset (CoordLiteral n)) (T : SeqLiteralTree n Payload) : Prop :=
  ∀ ω : Fin n → Bool, ∀ lit ∈ payloadLits (T.eval ω), lit ∈ T.observedPath ω

theorem SeqLiteralTree.observedPath_true {n : ℕ} {Payload : Type*}
    (T : SeqLiteralTree n Payload) (ω : Fin n → Bool) :
    ∀ lit ∈ T.observedPath ω, ω lit.1 = lit.2 := by
  induction T with
  | leaf _ => intro _ h; simp [SeqLiteralTree.observedPath] at h
  | branch i f t ihf iht =>
    intro lit hlit
    simp only [SeqLiteralTree.observedPath, List.mem_cons] at hlit
    rcases hlit with rfl | hrest
    · rfl
    · cases hω : ω i
      · simp only [hω, Bool.false_eq_true, ↓reduceIte] at hrest
        exact ihf lit hrest
      · simp only [hω, ↓reduceIte] at hrest
        exact iht lit hrest

theorem SeqLiteralTree.observedSound_implies_faithful {n : ℕ} {Payload : Type*}
    {payloadLits : Payload → Finset (CoordLiteral n)} {T : SeqLiteralTree n Payload}
    (hobs : T.ObservedSound payloadLits) :
    EvidenceFaithful (fun d ↦ subcube (payloadLits d)) T.eval :=
  fun ω lit hlit ↦ T.observedPath_true ω lit (hobs ω lit hlit)

theorem SeqLiteralTree.stoppingDepth_le_height {n : ℕ} {Payload : Type*}
    (T : SeqLiteralTree n Payload) (ω : Fin n → Bool) :
    T.stoppingDepth ω ≤ T.height := by
  induction T with
  | leaf _ => simp [SeqLiteralTree.stoppingDepth, SeqLiteralTree.observedPath, SeqLiteralTree.height]
  | branch i f t ihf iht =>
    change (f.observedPath ω).length ≤ f.height at ihf
    change (t.observedPath ω).length ≤ t.height at iht
    simp only [SeqLiteralTree.stoppingDepth, SeqLiteralTree.observedPath, List.length_cons,
      SeqLiteralTree.height]
    cases ω i <;> simp at * <;> omega

theorem SeqLiteralTree.nonRepeating_nodup_and_height {n : ℕ} {Payload : Type*}
    (T : SeqLiteralTree n Payload) (seen : Finset (Fin n)) (hnr : T.NonRepeating seen) :
    T.height + seen.card ≤ n ∧
      ∀ ω : Fin n → Bool,
        (∀ lit ∈ T.observedPath ω, lit.1 ∉ seen) ∧
          ((T.observedPath ω).map Prod.fst).Nodup := by
  induction T generalizing seen with
  | leaf _ =>
    refine ⟨?_, fun _ ↦ ⟨fun _ h ↦ by simp [SeqLiteralTree.observedPath] at h, by
      simp [SeqLiteralTree.observedPath]⟩⟩
    have hle := Finset.card_le_univ seen
    rw [Fintype.card_fin] at hle
    simpa [SeqLiteralTree.height] using hle
  | branch i f t ihf iht =>
    rcases hnr with ⟨hi_not, hnr_f, hnr_t⟩
    have hcard_ins : (insert i seen).card = seen.card + 1 := Finset.card_insert_of_notMem hi_not
    have hf := ihf (insert i seen) hnr_f
    have ht := iht (insert i seen) hnr_t
    refine ⟨by simp only [SeqLiteralTree.height]; omega, fun ω ↦ ?_⟩
    simp only [SeqLiteralTree.observedPath]
    cases hω : ω i
    · simp only [Bool.false_eq_true, ↓reduceIte, List.map_cons]
      rcases hf.2 ω with ⟨hdisj, hnodup⟩
      refine ⟨?_, List.nodup_cons.mpr ⟨?_, hnodup⟩⟩
      · intro lit hlit
        rcases List.mem_cons.mp hlit with rfl | htl
        · exact hi_not
        · exact fun hs ↦ hdisj lit htl (Finset.mem_insert_of_mem hs)
      · intro hmem
        rcases List.mem_map.mp hmem with ⟨lit, hlit, heq⟩
        exact hdisj lit hlit (heq ▸ Finset.mem_insert_self i seen)
    · simp only [↓reduceIte, List.map_cons]
      rcases ht.2 ω with ⟨hdisj, hnodup⟩
      refine ⟨?_, List.nodup_cons.mpr ⟨?_, hnodup⟩⟩
      · intro lit hlit
        rcases List.mem_cons.mp hlit with rfl | htl
        · exact hi_not
        · exact fun hs ↦ hdisj lit htl (Finset.mem_insert_of_mem hs)
      · intro hmem
        rcases List.mem_map.mp hmem with ⟨lit, hlit, heq⟩
        exact hdisj lit hlit (heq ▸ Finset.mem_insert_self i seen)

theorem SeqLiteralTree.card_payloadLits_le_stoppingDepth {n : ℕ} {Payload : Type*}
    {payloadLits : Payload → Finset (CoordLiteral n)} {T : SeqLiteralTree n Payload}
    (hnr : T.NonRepeating ∅) (hobs : T.ObservedSound payloadLits) (ω : Fin n → Bool) :
    (payloadLits (T.eval ω)).card ≤ T.stoppingDepth ω ∧
      T.stoppingDepth ω ≤ T.height ∧
      T.height ≤ n := by
  have hmain := T.nonRepeating_nodup_and_height ∅ hnr
  have hnodup_lits : (T.observedPath ω).Nodup := (hmain.2 ω).2.of_map Prod.fst
  have hsub : payloadLits (T.eval ω) ⊆ (T.observedPath ω).toFinset :=
    fun lit hlit ↦ List.mem_toFinset.mpr (hobs ω lit hlit)
  have hcard_le : (payloadLits (T.eval ω)).card ≤ T.stoppingDepth ω := by
    calc (payloadLits (T.eval ω)).card
        ≤ (T.observedPath ω).toFinset.card := Finset.card_le_card hsub
      _ = (T.observedPath ω).length := List.toFinset_card_of_nodup hnodup_lits
      _ = T.stoppingDepth ω := rfl
  exact ⟨hcard_le, T.stoppingDepth_le_height ω, by simpa using hmain.1⟩

/-- Reachable consistent positive worlds hitting a certified leaf in a height-`≤ h` non-repeating
sequential decision tree stop at depth `1 ≤ r*(ω) ≤ h` (with `(payloadLits (T.eval ω)).card ≤ r*(ω) ≤ h`)
and witness an observed positive coordinate `(i, true) ∈ payloadLits (T.eval ω)` that alone forms
a `1`-literal ex-post sufficient certificate. -/
theorem thm1_seq_tree_certified_positive_leaf_depth_le_h {n h : ℕ} {Payload : Type*}
    (payloadLits : Payload → Finset (CoordLiteral n))
    (T : SeqLiteralTree n Payload)
    (hnr : T.NonRepeating ∅)
    (hobs : T.ObservedSound payloadLits)
    (hheight : T.height ≤ h)
    (ω : Fin n → Bool)
    (hpos : orQuery ω = true)
    (hcert : ExPostSufficient (fun d ↦ subcube (payloadLits d)) orQuery (T.eval ω)) :
    1 ≤ T.stoppingDepth ω ∧
      T.stoppingDepth ω ≤ h ∧
      (payloadLits (T.eval ω)).card ≤ T.stoppingDepth ω ∧
      ∃ i : Fin n, (i, true) ∈ payloadLits (T.eval ω) ∧ (i, true) ∈ T.observedPath ω := by
  have hb := T.card_payloadLits_le_stoppingDepth hnr hobs ω
  have hex_pos : ∃ i : Fin n, (i, true) ∈ payloadLits (T.eval ω) := by
    by_contra hnone
    let z₀ : Fin n → Bool := fun _ ↦ false
    have hz₀_mem : z₀ ∈ subcube (payloadLits (T.eval ω)) := by
      intro p hp
      rcases p with ⟨i, b⟩
      cases b
      · rfl
      · exfalso; exact hnone ⟨i, hp⟩
    have hfaith_ω := (T.observedSound_implies_faithful hobs) ω
    have hsame := hcert.2 ⟨z₀, hz₀_mem, rfl⟩ ⟨ω, hfaith_ω, rfl⟩
    have hz₀_false : orQuery z₀ = false := by simp [orQuery, z₀]
    exact Bool.noConfusion (hz₀_false.symm.trans (hsame.trans hpos))
  rcases hex_pos with ⟨i, hi_mem⟩
  have hi_path : (i, true) ∈ T.observedPath ω := hobs ω (i, true) hi_mem
  have hcard_pos : 1 ≤ (payloadLits (T.eval ω)).card :=
    Finset.card_pos.mpr ⟨(i, true), hi_mem⟩
  exact ⟨le_trans hcard_pos hb.1, le_trans hb.2.1 hheight, hb.1, i, hi_mem, hi_path⟩

/-- Canonical non-repeating first-one-stopping sequential tree probing `coords` in order and
emitting the single positive witness literal `{(i, true)}` upon seeing `1` (or full negative path). -/
def firstOneSeqTree {n : ℕ} : List (Fin n) → List (CoordLiteral n) →
    SeqLiteralTree n (Finset (CoordLiteral n))
  | [], acc => .leaf acc.toFinset
  | i :: rest, acc =>
      .branch i (firstOneSeqTree rest ((i, false) :: acc)) (.leaf {(i, true)})

theorem firstOneSeqTree_props {n : ℕ} (coords : List (Fin n)) (acc : List (CoordLiteral n))
    (seen : Finset (Fin n))
    (hnodup : coords.Nodup)
    (hdisj : ∀ i ∈ coords, i ∉ seen) :
    let T := firstOneSeqTree coords acc
    T.NonRepeating seen ∧
      T.height = coords.length ∧
      ∀ ω : Fin n → Bool,
        ((∃ i ∈ coords, ω i = true) →
          1 ≤ T.stoppingDepth ω ∧
          T.stoppingDepth ω ≤ coords.length ∧
          (T.eval ω).card = 1 ∧
          ExPostSufficient subcube orQuery (T.eval ω)) := by
  induction coords generalizing acc seen with
  | nil =>
    refine ⟨trivial, rfl, fun _ ↦ ?_⟩
    rintro ⟨_, hmem, _⟩
    cases hmem
  | cons i rest ih =>
    rcases List.nodup_cons.mp hnodup with ⟨hi_not_rest, hrest_nodup⟩
    have hi_not_seen : i ∉ seen := hdisj i List.mem_cons_self
    have hdisj_ins : ∀ j ∈ rest, j ∉ insert i seen := by
      intro j hj hmem
      rcases Finset.mem_insert.mp hmem with rfl | hjs
      · exact hi_not_rest hj
      · exact hdisj j (List.mem_cons_of_mem i hj) hjs
    have hsub := ih ((i, false) :: acc) (insert i seen) hrest_nodup hdisj_ins
    refine ⟨⟨hi_not_seen, hsub.1, trivial⟩, ?_, fun ω ↦ ?_⟩
    · simp only [firstOneSeqTree, SeqLiteralTree.height, List.length_cons, hsub.2.1]
      omega
    · intro hex
      simp only [firstOneSeqTree, SeqLiteralTree.stoppingDepth, SeqLiteralTree.observedPath,
        SeqLiteralTree.eval, List.length_cons]
      cases hω : ω i
      · simp only [Bool.false_eq_true, ↓reduceIte]
        have hex_rest : ∃ j ∈ rest, ω j = true := by
          rcases hex with ⟨j, hj, hωj⟩
          rcases List.mem_cons.mp hj with rfl | htl
          · exact Bool.noConfusion (hω.symm.trans hωj)
          · exact ⟨j, htl, hωj⟩
        rcases hsub.2.2 ω hex_rest with ⟨h1, hle, hcard, hsuff⟩
        change 1 ≤ ((firstOneSeqTree rest ((i, false) :: acc)).observedPath ω).length at h1
        change ((firstOneSeqTree rest ((i, false) :: acc)).observedPath ω).length ≤ rest.length at hle
        exact ⟨by omega, by omega, hcard, hsuff⟩
      · simp only [↓reduceIte, List.length_nil, Finset.card_singleton]
        refine ⟨by omega, by omega, trivial, ⟨⟨ω, fun p hp ↦ ?_⟩, ?_⟩⟩
        · rcases Finset.mem_singleton.mp hp with rfl
          exact hω
        · rintro _ ⟨ω₁, h₁, rfl⟩ _ ⟨ω₂, h₂, rfl⟩
          have ho₁ : orQuery ω₁ = true :=
            decide_eq_true ⟨i, h₁ (i, true) (Finset.mem_singleton_self _)⟩
          have ho₂ : orQuery ω₂ = true :=
            decide_eq_true ⟨i, h₂ (i, true) (Finset.mem_singleton_self _)⟩
          exact ho₁.trans ho₂.symm

/-- Unconditional Parity Full-Cost `n` Theorem on General Sequential Decision Trees:
For ANY non-repeating observed-sound sequential literal-reading decision tree `T` with arbitrary
`Payload` and `payloadLits : Payload → Finset (CoordLiteral n)` achieving universal ex-post
sufficiency and fiber coincidence `T.eval ⁻¹' {d} = subcube (payloadLits d)`, `T` MUST have full
height `T.height = n` and MUST probe & emit all `n` literals (`r*(ω⁺) = n`, `|payloadLits| = n`)
on at least one positive world `ω⁺` (`orQuery ω⁺ = true`). -/
theorem thm1_seq_tree_fiber_coincidence_forces_full_cost_n {n : ℕ} {Payload : Type*}
    (hn : 1 ≤ n)
    (payloadLits : Payload → Finset (CoordLiteral n))
    (T : SeqLiteralTree n Payload)
    (hnr : T.NonRepeating ∅)
    (hobs : T.ObservedSound payloadLits)
    (hsuff : ∀ d ∈ Set.range T.eval, ExPostSufficient (fun d ↦ subcube (payloadLits d)) orQuery d)
    (hcoinc : ∀ d ∈ Set.range T.eval, T.eval ⁻¹' {d} = subcube (payloadLits d)) :
    T.height = n ∧
      (payloadLits (T.eval (fun _ ↦ false))).card = n ∧
      T.stoppingDepth (fun _ ↦ false) = n ∧
      ∃ ω_pos : Fin n → Bool,
        orQuery ω_pos = true ∧
        (payloadLits (T.eval ω_pos)).card = n ∧
        T.stoppingDepth ω_pos = n := by
  have hfaith := T.observedSound_implies_faithful hobs
  rcases thm1_payloadLits_parity_lower_bound hn payloadLits T.eval hfaith hsuff hcoinc with
    ⟨hz₀_ge, ω_pos, hpos, hpos_ge⟩
  have hb₀ := T.card_payloadLits_le_stoppingDepth hnr hobs (fun _ ↦ false)
  have hb_pos := T.card_payloadLits_le_stoppingDepth hnr hobs ω_pos
  exact ⟨by omega, by omega, by omega, ω_pos, hpos, by omega, by omega⟩

/-- Non-repeating first-one unmergeability: any literal subcube containing two distinct unit
worlds `e_i` and `e_j` (`i ≠ j`) necessarily contains `0^h`, violating positive sufficiency. -/
theorem thm1_coord_literal_unit_pair_admits_zero {h : ℕ} {i j : Fin h} (hij : i ≠ j)
    (L : Finset (Fin h × Bool))
    (hei : Function.update (fun _ ↦ false) i true ∈ subcube L)
    (hej : Function.update (fun _ ↦ false) j true ∈ subcube L) :
    (fun _ : Fin h ↦ false) ∈ subcube L := by
  intro p hp
  by_cases hpi : p.1 = i
  · have h := hej p hp
    rw [hpi, Function.update_of_ne hij] at h
    exact h
  · have h := hei p hp
    rw [Function.update_of_ne hpi] at h
    exact h

/-- `1`-literal upper bound without fiber coincidence: on every positive world `ω`, a single
positive literal `{(i, true)}` achieves faithfulness and ex-post sufficiency with cost `1`. -/
theorem thm1_coord_literal_single_witness_upper_bound {h : ℕ}
    (ω : Fin h → Bool) (hpos : orQuery ω = true) :
    ∃ L : Finset (Fin h × Bool),
      L.card = 1 ∧ ω ∈ subcube L ∧ ExPostSufficient subcube orQuery L := by
  simp only [orQuery, decide_eq_true_eq] at hpos
  rcases hpos with ⟨i, hi⟩
  refine ⟨{(i, true)}, Finset.card_singleton _, ?_, ?_⟩
  · intro p hp
    rcases Finset.mem_singleton.mp hp with rfl
    exact hi
  · refine ⟨⟨ω, fun p hp ↦ by rcases Finset.mem_singleton.mp hp with rfl; exact hi⟩, ?_⟩
    rintro _ ⟨ω₁, h₁, rfl⟩ _ ⟨ω₂, h₂, rfl⟩
    have ho₁ : orQuery ω₁ = true :=
      decide_eq_true ⟨i, h₁ (i, true) (Finset.mem_singleton_self _)⟩
    have ho₂ : orQuery ω₂ = true :=
      decide_eq_true ⟨i, h₂ (i, true) (Finset.mem_singleton_self _)⟩
    exact ho₁.trans ho₂.symm

/-- A positive probe ends the execution immediately; only the zero branch continues. -/
def SeqLiteralTree.FirstOneStopping {n : ℕ} {Payload : Type*} : SeqLiteralTree n Payload → Prop
  | .leaf _ => True
  | .branch _ f t => f.FirstOneStopping ∧ ∃ d, t = .leaf d

/-- Distinct leaf payloads, stated structurally rather than assuming path recovery. -/
def SeqLiteralTree.SeparatedLeaves {n : ℕ} {Payload : Type*} : SeqLiteralTree n Payload → Prop
  | .leaf _ => True
  | .branch _ f t => f.SeparatedLeaves ∧ t.SeparatedLeaves ∧
      ∀ ω ν, f.eval ω ≠ t.eval ν

theorem SeqLiteralTree.observedPath_eq_of_eval_eq {n : ℕ} {Payload : Type*}
    (T : SeqLiteralTree n Payload) (hsep : T.SeparatedLeaves)
    (ω ν : Fin n → Bool) (heq : T.eval ω = T.eval ν) :
    T.observedPath ω = T.observedPath ν := by
  induction T with
  | leaf _ => rfl
  | branch i f t ihf iht =>
    rcases hsep with ⟨hf, ht, hdis⟩
    cases hω : ω i <;> cases hν : ν i
    · simpa [observedPath, hω, hν] using
        congrArg (List.cons (i, false)) (ihf hf (by simpa [eval, hω, hν] using heq))
    · exact (hdis ω ν (by simpa [eval, hω, hν] using heq)).elim
    · exact (hdis ν ω (by simpa [eval, hω, hν] using heq.symm)).elim
    · simpa [observedPath, hω, hν] using
        congrArg (List.cons (i, true)) (iht ht (by simpa [eval, hω, hν] using heq))

/-- A separated tree with literal-subcube fibers must emit every observed literal.
Omitting a literal permits flipping its coordinate while keeping the same payload. -/
theorem SeqLiteralTree.payload_eq_observedPath_at {n : ℕ} {Payload : Type*}
    (payloadLits : Payload → Finset (CoordLiteral n)) (T : SeqLiteralTree n Payload)
    (hobs : T.ObservedSound payloadLits)
    (hcoinc : ∀ d ∈ Set.range T.eval, T.eval ⁻¹' {d} = subcube (payloadLits d))
    (ω : Fin n → Bool)
    (hpath : ∀ ν, T.eval ν = T.eval ω → T.observedPath ν = T.observedPath ω) :
    payloadLits (T.eval ω) = (T.observedPath ω).toFinset := by
  apply Finset.Subset.antisymm
  · exact fun lit hlit ↦ List.mem_toFinset.mpr (hobs ω lit hlit)
  · intro lit hlit
    have hp := List.mem_toFinset.mp hlit
    by_contra hnot
    let ν := Function.update ω lit.1 (!ω lit.1)
    have hν : ν ∈ subcube (payloadLits (T.eval ω)) := by
      intro p hpL
      have hpω := T.observedPath_true ω p (hobs ω p hpL)
      have hne : p.1 ≠ lit.1 := by
        intro heq
        have hpeq : p = lit := Prod.ext heq (by
          rw [heq] at hpω
          exact hpω.symm.trans (T.observedPath_true ω lit hp))
        exact hnot (hpeq ▸ hpL)
      simpa [ν, Function.update_of_ne hne] using hpω
    have heval : T.eval ν = T.eval ω := by
      have : ν ∈ T.eval ⁻¹' {T.eval ω} := by
        rw [hcoinc _ ⟨ω, rfl⟩]
        exact hν
      exact this
    have heqpath := hpath ν heval
    have ht := T.observedPath_true ν lit (heqpath.symm ▸ hp)
    have hw := T.observedPath_true ω lit hp
    simp [ν, hw] at ht

theorem SeqLiteralTree.payload_eq_observedPath {n : ℕ} {Payload : Type*}
    (payloadLits : Payload → Finset (CoordLiteral n)) (T : SeqLiteralTree n Payload)
    (hsep : T.SeparatedLeaves) (hobs : T.ObservedSound payloadLits)
    (hcoinc : ∀ d ∈ Set.range T.eval, T.eval ⁻¹' {d} = subcube (payloadLits d))
    (ω : Fin n → Bool) : payloadLits (T.eval ω) = (T.observedPath ω).toFinset :=
  T.payload_eq_observedPath_at payloadLits hobs hcoinc ω
    (fun ν heq ↦ T.observedPath_eq_of_eval_eq hsep ν ω heq)

/-- Every positive first-one path pays exactly its stopping depth, under distinct
leaf payloads and fiber coincidence. This is `k`, not `n` on an early branch. -/
theorem thm1_first_one_every_positive_path_cost_eq_depth {n : ℕ} {Payload : Type*}
    (payloadLits : Payload → Finset (CoordLiteral n)) (T : SeqLiteralTree n Payload)
    (_hfirst : T.FirstOneStopping) (hsep : T.SeparatedLeaves)
    (hnr : T.NonRepeating ∅) (hobs : T.ObservedSound payloadLits)
    (hcoinc : ∀ d ∈ Set.range T.eval, T.eval ⁻¹' {d} = subcube (payloadLits d))
    (ω : Fin n → Bool) (_hpos : orQuery ω = true) :
    (payloadLits (T.eval ω)).card = T.stoppingDepth ω := by
  rw [T.payload_eq_observedPath payloadLits hsep hobs hcoinc ω,
    List.toFinset_card_of_nodup (((T.nonRepeating_nodup_and_height ∅ hnr).2 ω).2.of_map Prod.fst)]
  rfl

theorem SeqLiteralTree.firstOne_true_literal_unique {n : ℕ} {Payload : Type*}
    (T : SeqLiteralTree n Payload) (hfirst : T.FirstOneStopping) (ω : Fin n → Bool)
    {i j : Fin n} (hi : (i, true) ∈ T.observedPath ω) (hj : (j, true) ∈ T.observedPath ω) :
    i = j := by
  induction T with
  | leaf _ => simp [observedPath] at hi
  | branch k f t ihf _ =>
    rcases hfirst with ⟨hf, d, rfl⟩
    cases hω : ω k
    · simp [observedPath, hω] at hi hj
      exact ihf hf hi hj
    · simp [observedPath, hω] at hi hj
      exact hi.trans hj.symm

theorem SeqLiteralTree.eval_eq_of_agrees_on_path {n : ℕ} {Payload : Type*}
    (T : SeqLiteralTree n Payload) (ω ν : Fin n → Bool)
    (h : ∀ lit ∈ T.observedPath ω, ν lit.1 = lit.2) : T.eval ν = T.eval ω := by
  induction T with
  | leaf _ => rfl
  | branch i f t ihf iht =>
    have hi := h (i, ω i) (by simp [observedPath])
    cases hω : ω i
    · simp only [eval, hω, hi, Bool.false_eq_true, ↓reduceIte]
      exact ihf (fun lit hlit ↦ h lit (by simp [observedPath, hω, hlit]))
    · simp only [eval, hω, hi, ↓reduceIte]
      exact iht (fun lit hlit ↦ h lit (by simp [observedPath, hω, hlit]))

theorem SeqLiteralTree.firstOne_unit_follows {n : ℕ} {Payload : Type*}
    (T : SeqLiteralTree n Payload) (hfirst : T.FirstOneStopping) (ω : Fin n → Bool)
    {i : Fin n} (hi : (i, true) ∈ T.observedPath ω) :
    T.eval (Function.update (fun _ ↦ false) i true) = T.eval ω := by
  apply T.eval_eq_of_agrees_on_path
  rintro ⟨j, b⟩ hj
  cases b
  · have hji : j ≠ i := by
      intro heq
      have h0 := T.observedPath_true ω (j, false) hj
      have h1 := T.observedPath_true ω (i, true) hi
      simp_all
    simp [Function.update_of_ne hji]
  · have heq := T.firstOne_true_literal_unique hfirst ω hi hj
    simp [heq]

theorem SeqLiteralTree.firstOne_path_eq_of_common_true {n : ℕ} {Payload : Type*}
    (T : SeqLiteralTree n Payload) (hfirst : T.FirstOneStopping)
    (seen : Finset (Fin n)) (hnr : T.NonRepeating seen) (ω ν : Fin n → Bool)
    {i : Fin n} (hi : (i, true) ∈ T.observedPath ω) (hj : (i, true) ∈ T.observedPath ν) :
    T.observedPath ω = T.observedPath ν := by
  induction T generalizing seen with
  | leaf _ => simp [observedPath] at hi
  | branch k f t ihf _ =>
    rcases hfirst with ⟨hf, d, rfl⟩
    rcases hnr with ⟨_, hnrF, _⟩
    cases hω : ω k <;> cases hν : ν k
    · simp [observedPath, hω] at hi
      simp [observedPath, hν] at hj
      simpa [observedPath, hω, hν] using
        congrArg (List.cons (k, false)) (ihf hf (insert k seen) hnrF hi hj)
    · simp [observedPath, hν] at hj
      subst i
      simp [observedPath, hω] at hi
      exact ((f.nonRepeating_nodup_and_height (insert k seen) hnrF).2 ω).1
        (k, true) hi (Finset.mem_insert_self k seen) |>.elim
    · simp [observedPath, hω] at hi
      subst i
      simp [observedPath, hν] at hj
      exact ((f.nonRepeating_nodup_and_height (insert k seen) hnrF).2 ν).1
        (k, true) hj (Finset.mem_insert_self k seen) |>.elim
    · simp [observedPath, hω, hν]

/-- Positive leaf separation follows from unit-world unmergeability; distinct
payloads need not be postulated as an additional hypothesis. -/
theorem thm1_first_one_every_positive_path_cost_eq_depth_of_sufficiency
    {n : ℕ} {Payload : Type*} (payloadLits : Payload → Finset (CoordLiteral n))
    (T : SeqLiteralTree n Payload) (hfirst : T.FirstOneStopping)
    (hnr : T.NonRepeating ∅) (hobs : T.ObservedSound payloadLits)
    (hsuff : ∀ d ∈ Set.range T.eval, ExPostSufficient (fun d ↦ subcube (payloadLits d)) orQuery d)
    (hcoinc : ∀ d ∈ Set.range T.eval, T.eval ⁻¹' {d} = subcube (payloadLits d))
    (ω : Fin n → Bool) (hpos : orQuery ω = true) :
    (payloadLits (T.eval ω)).card = T.stoppingDepth ω := by
  have hfaith := T.observedSound_implies_faithful hobs
  have hcert := hsuff _ ⟨ω, rfl⟩
  obtain ⟨i, _, hi⟩ := (thm1_seq_tree_certified_positive_leaf_depth_le_h
    payloadLits T hnr hobs le_rfl ω hpos hcert).2.2.2
  have hui := T.firstOne_unit_follows hfirst ω hi
  have hL : payloadLits (T.eval ω) = (T.observedPath ω).toFinset :=
    T.payload_eq_observedPath_at payloadLits hobs hcoinc ω (by
      intro ν heval
      have hν : ν ∈ subcube (payloadLits (T.eval ω)) := by simpa only [heval] using hfaith ν
      have hposν : orQuery ν = true := (hcert.2 ⟨ν, hν, rfl⟩ ⟨ω, hfaith ω, rfl⟩).trans hpos
      obtain ⟨j, _, hj⟩ := (thm1_seq_tree_certified_positive_leaf_depth_le_h
        payloadLits T hnr hobs le_rfl ν hposν (hsuff _ ⟨ν, rfl⟩)).2.2.2
      have huj := T.firstOne_unit_follows hfirst ν hj
      have hij : i = j := by
        by_contra hne
        have hei : Function.update (fun _ ↦ false) i true ∈ subcube (payloadLits (T.eval ω)) := by
          simpa only [hui] using hfaith (Function.update (fun _ ↦ false) i true)
        have hej : Function.update (fun _ ↦ false) j true ∈ subcube (payloadLits (T.eval ω)) := by
          simpa only [huj, heval] using hfaith (Function.update (fun _ ↦ false) j true)
        have hz := thm1_coord_literal_unit_pair_admits_zero hne _ hei hej
        have hfalse := (hcert.2 ⟨(fun _ ↦ false), hz, rfl⟩ ⟨ω, hfaith ω, rfl⟩).trans hpos
        simp [orQuery] at hfalse
      subst j
      exact (T.firstOne_path_eq_of_common_true hfirst ∅ hnr ω ν hi hj).symm)
  rw [hL, List.toFinset_card_of_nodup (((T.nonRepeating_nodup_and_height ∅ hnr).2 ω).2.of_map Prod.fst)]
  rfl

/-- The last positive branch is reached by a unit world and has full cost `n`. -/
theorem thm1_first_one_last_unit_world_full_cost {n : ℕ} {Payload : Type*} (hn : 1 ≤ n)
    (payloadLits : Payload → Finset (CoordLiteral n)) (T : SeqLiteralTree n Payload)
    (hfirst : T.FirstOneStopping) (hnr : T.NonRepeating ∅) (hobs : T.ObservedSound payloadLits)
    (hsuff : ∀ d ∈ Set.range T.eval, ExPostSufficient (fun d ↦ subcube (payloadLits d)) orQuery d)
    (hcoinc : ∀ d ∈ Set.range T.eval, T.eval ⁻¹' {d} = subcube (payloadLits d)) :
    ∃ i : Fin n, let ω := Function.update (fun _ ↦ false) i true
      orQuery ω = true ∧ (payloadLits (T.eval ω)).card = n ∧ T.stoppingDepth ω = n := by
  rcases thm1_seq_tree_fiber_coincidence_forces_full_cost_n hn payloadLits T hnr hobs hsuff hcoinc with
    ⟨_, _, _, ω, hpos, hcard, _⟩
  rcases (thm1_seq_tree_certified_positive_leaf_depth_le_h payloadLits T hnr hobs le_rfl ω hpos
    (hsuff _ ⟨ω, rfl⟩)).2.2.2 with ⟨i, _, hi⟩
  let ν := Function.update (fun _ : Fin n ↦ false) i true
  have heval : T.eval ν = T.eval ω := T.firstOne_unit_follows hfirst ω hi
  have hb := T.card_payloadLits_le_stoppingDepth hnr hobs ν
  refine ⟨i, ?_, ?_, ?_⟩
  · exact decide_eq_true ⟨i, by simp⟩
  · change (payloadLits (T.eval ν)).card = n
    rw [heval]
    exact hcard
  · change T.stoppingDepth ν = n
    rw [heval, hcard] at hb
    omega

end Theorem1Part2a

section Theorem1Part2b

/-- All binary strings (`List Bool`) of length strictly less than `m`. -/
def shortBitstrings : ℕ → Finset (List Bool)
  | 0 => ∅
  | k + 1 =>
    insert [] ((shortBitstrings k).image (false :: ·) ∪ (shortBitstrings k).image (true :: ·))

theorem mem_shortBitstrings_iff (m : ℕ) (s : List Bool) :
    s ∈ shortBitstrings m ↔ s.length < m := by
  induction m generalizing s with
  | zero => simp [shortBitstrings]
  | succ k ih =>
    cases s with
    | nil => simp [shortBitstrings]
    | cons b tl =>
      simp only [shortBitstrings, Finset.mem_insert, reduceCtorEq, false_or, Finset.mem_union,
        Finset.mem_image, List.length_cons, Nat.add_lt_add_iff_right]
      cases b <;> simp [ih tl]

theorem card_shortBitstrings (m : ℕ) :
    (shortBitstrings m).card + 1 = 2 ^ m := by
  induction m with
  | zero => simp [shortBitstrings]
  | succ k ih =>
    simp only [shortBitstrings]
    have hnil : ([] : List Bool) ∉
        (shortBitstrings k).image (false :: ·) ∪ (shortBitstrings k).image (true :: ·) := by
      simp
    have hdisj : Disjoint ((shortBitstrings k).image (false :: ·))
        ((shortBitstrings k).image (true :: ·)) := by
      rw [Finset.disjoint_left]
      intro s h₁ h₂
      rcases Finset.mem_image.mp h₁ with ⟨_, _, rfl⟩
      rcases Finset.mem_image.mp h₂ with ⟨_, _, heq⟩
      cases heq
    have hinjF : Set.InjOn (false :: ·) ↑(shortBitstrings k) :=
      fun _ _ _ _ h ↦ (List.cons.inj h).2
    have hinjT : Set.InjOn (true :: ·) ↑(shortBitstrings k) :=
      fun _ _ _ _ h ↦ (List.cons.inj h).2
    rw [Finset.card_insert_of_notMem hnil, Finset.card_union_of_disjoint hdisj,
      Finset.card_image_of_injOn hinjF, Finset.card_image_of_injOn hinjT]
    have hpow : 2 ^ (k + 1) = 2 * 2 ^ k := by ring
    omega

/-- Equality query `A_q(u, v) = decide (u = v)` on two `m`-bit sources (`m = h * B`). -/
def twoSourceEqQuery (m : ℕ) [DecidableEq (Fin m → Bool)]
    (w : (Fin m → Bool) × (Fin m → Bool)) : Bool :=
  decide (w.1 = w.2)

/-- Theorem 1(2b), Signal-Fiber Upper Bound: a `1`-bit payload suffices for signal-fiber uniqueness. -/
theorem thm1_two_source_signal_one_bit (h B : ℕ) :
    let m := h * B
    let π : ((Fin m → Bool) × (Fin m → Bool)) → List Bool := fun w ↦ [twoSourceEqQuery m w]
    (∀ w, (π w).length = 1) ∧
      ∀ d ∈ Set.range π, (twoSourceEqQuery m '' (π ⁻¹' {d})).Subsingleton := by
  intro m π
  refine ⟨fun _ ↦ rfl, ?_⟩
  rintro d ⟨w₀, rfl⟩ _ ⟨w₁, hw₁, rfl⟩ _ ⟨w₂, hw₂, rfl⟩
  have h₁ : [twoSourceEqQuery m w₁] = [twoSourceEqQuery m w₀] := hw₁
  have h₂ : [twoSourceEqQuery m w₂] = [twoSourceEqQuery m w₀] := hw₂
  exact (List.cons.inj h₁).1.trans (List.cons.inj h₂).1.symm

/-- Theorem 1(2b), Syntax-Free Rectangular Ex-Post Lower Bound (Vol. I §1.4 & Vol. III §B.2(2)):
Any faithful ex-post sufficient policy `π` with rectangular `Ω_ev(D) = Ω₁(D) ×ˢ Ω₂(D)` must emit
a binary string of length at least `h * B` on at least one diagonal world `(u, u)`. -/
theorem thm1_two_source_rectangular_lower_bound (h B : ℕ)
    (Ω₁ Ω₂ : List Bool → Set (Fin (h * B) → Bool))
    (π : ((Fin (h * B) → Bool) × (Fin (h * B) → Bool)) → List Bool)
    (hfaith : EvidenceFaithful (fun d ↦ Ω₁ d ×ˢ Ω₂ d) π)
    (hsuff : ∀ d ∈ Set.range π, ExPostSufficient (fun d ↦ Ω₁ d ×ˢ Ω₂ d)
      (twoSourceEqQuery (h * B)) d) :
    ∃ u : Fin (h * B) → Bool, h * B ≤ (π (u, u)).length := by
  let m := h * B
  have hinj : Function.Injective (fun u : Fin m → Bool ↦ π (u, u)) := by
    intro u₁ u₂ heq
    have heq' : π (u₁, u₁) = π (u₂, u₂) := heq
    have hf₁ : (u₁, u₁) ∈ Ω₁ (π (u₁, u₁)) ×ˢ Ω₂ (π (u₁, u₁)) := hfaith (u₁, u₁)
    have hf₂ : (u₂, u₂) ∈ Ω₁ (π (u₂, u₂)) ×ˢ Ω₂ (π (u₂, u₂)) := hfaith (u₂, u₂)
    rw [← heq'] at hf₂
    have hmixed : (u₁, u₂) ∈ Ω₁ (π (u₁, u₁)) ×ˢ Ω₂ (π (u₁, u₁)) := ⟨hf₁.1, hf₂.2⟩
    have hsame := (hsuff (π (u₁, u₁)) ⟨(u₁, u₁), rfl⟩).2
      ⟨(u₁, u₂), hmixed, rfl⟩ ⟨(u₁, u₁), hf₁, rfl⟩
    have heq_true : twoSourceEqQuery m (u₁, u₁) = true := by simp [twoSourceEqQuery]
    have h12 : twoSourceEqQuery m (u₁, u₂) = true := hsame.trans heq_true
    simpa [twoSourceEqQuery] using h12
  by_contra hall_short
  have himg_sub : Finset.univ.image (fun u : Fin m → Bool ↦ π (u, u)) ⊆ shortBitstrings m := by
    intro d hd
    rcases Finset.mem_image.mp hd with ⟨u, _, rfl⟩
    exact (mem_shortBitstrings_iff m _).mpr
      (Nat.lt_of_not_ge fun hge ↦ hall_short ⟨u, hge⟩)
  have hcard_le := Finset.card_le_card himg_sub
  rw [Finset.card_image_of_injective _ hinj, Finset.card_univ] at hcard_le
  have hpi : Fintype.card (Fin m → Bool) = 2 ^ m := by simp
  have hshort := card_shortBitstrings m
  omega

end Theorem1Part2b

section DisagreementAndC15

/-- Vol. I §1.5: Under lossless observation intersection encoding, a static action set `S` is
ex-post sufficient for every world `ω` iff `⋃_{a ∈ S} Sep_a` covers all disagreement pairs `Δ_q`. -/
theorem static_obs_sufficient_iff_sep_covers {Ω Act Obs Y : Type*}
    (A_q : Ω → Y) (o : Act → Ω → Obs) (S : Set Act) :
    let evDom : Ω → Set Ω := fun ω ↦ {ω' | ∀ a ∈ S, o a ω' = o a ω}
    let Δ_q : Set (Ω × Ω) := {p | A_q p.1 ≠ A_q p.2}
    let Sep : Act → Set (Ω × Ω) := fun a ↦ {p ∈ Δ_q | o a p.1 ≠ o a p.2}
    (∀ ω : Ω, (A_q '' evDom ω).Subsingleton) ↔ Δ_q ⊆ ⋃ a ∈ S, Sep a := by
  intro evDom Δ_q Sep
  constructor
  · intro hsuff ⟨ω, ω'⟩ hdiff
    simp only [Set.mem_iUnion, Sep, Set.mem_ofPred_eq]
    by_contra hnosep
    have hmem : ω' ∈ evDom ω := fun a ha ↦
      Classical.byContradiction fun hne ↦ hnosep ⟨a, ha, hdiff, Ne.symm hne⟩
    have heq := hsuff ω ⟨ω, fun _ _ ↦ rfl, rfl⟩ ⟨ω', hmem, rfl⟩
    exact hdiff heq
  · intro hcov ω
    rintro _ ⟨ω₁, h₁, rfl⟩ _ ⟨ω₂, h₂, rfl⟩
    by_contra hdiff
    have hmem_delta : (ω₁, ω₂) ∈ Δ_q := hdiff
    rcases Set.mem_iUnion₂.mp (hcov hmem_delta) with ⟨a, ha, _, hne⟩
    exact hne ((h₁ a ha).trans (h₂ a ha).symm)

/-- Counterexample C15 (set-function completion form): Two-bit XOR completion utility has zero
single-step marginal gain from `∅` yet jumps to `1` on `{0, 1}`, violating submodularity
(`f({0,1}) + f(∅) > f({0}) + f({1})`). -/
theorem c15_xor_non_submodular_and_zero_single_step :
    let pairs : List (Bool × Bool) := [(false, false), (false, true), (true, false), (true, true)]
    let A_xor : Bool × Bool → Bool := fun w ↦ xor w.1 w.2
    let sameObs (S : Finset (Fin 2)) (w w' : Bool × Bool) : Bool :=
      (!(decide ((0 : Fin 2) ∈ S)) || (w'.1 == w.1)) &&
      (!(decide ((1 : Fin 2) ∈ S)) || (w'.2 == w.2))
    let resolved (S : Finset (Fin 2)) : ℕ :=
      if pairs.all (fun w ↦ pairs.all (fun w' ↦ !(sameObs S w w') || (A_xor w' == A_xor w)))
      then 1 else 0
    resolved ∅ = 0 ∧ resolved {0} = 0 ∧ resolved {1} = 0 ∧ resolved {0, 1} = 1 ∧
      resolved ({0} ∪ {1}) + resolved ({0} ∩ {1}) > resolved {0} + resolved {1} := by
  decide

/-! ### Counterexample C15: Uniform-Prior Conditional Probabilities and Shannon Entropy Reduction -/

/-- Base-2 Shannon entropy in bits (`0 * log₂ 0 = 0` holds automatically in `ℝ`). -/
noncomputable def shannonEntropyBits {α : Type*} [Fintype α] (p : α → ℝ) : ℝ :=
  - ∑ a : α, p a * (Real.log (p a) / Real.log 2)

/-- Uniform prior over two independent fair bits `(X₁, X₂) ∈ Bool × Bool`. -/
noncomputable def c15Prior (_ : Bool × Bool) : ℝ := (1 : ℝ) / 4

/-- Event probability under `c15Prior`. -/
noncomputable def c15Prob (E : Bool × Bool → Bool) : ℝ :=
  ∑ w : Bool × Bool, if E w then c15Prior w else 0

/-- Target XOR query `Y = X₁ ⊕ X₂`. -/
def c15Target (w : Bool × Bool) : Bool := xor w.1 w.2

/-- Marginal distribution `P(Y = y)`. -/
noncomputable def c15MarginalY (y : Bool) : ℝ := c15Prob (fun w ↦ c15Target w == y)

/-- Marginal distributions `P(X₁ = b)` and `P(X₂ = b)`. -/
noncomputable def c15MarginalX1 (b : Bool) : ℝ := c15Prob (fun w ↦ w.1 == b)
noncomputable def c15MarginalX2 (b : Bool) : ℝ := c15Prob (fun w ↦ w.2 == b)

/-- Single-step conditional probabilities `P(Y = y | X₁ = b)` and `P(Y = y | X₂ = b)`. -/
noncomputable def c15CondYGivenX1 (y b : Bool) : ℝ :=
  c15Prob (fun w ↦ (c15Target w == y) && (w.1 == b)) / c15MarginalX1 b

noncomputable def c15CondYGivenX2 (y b : Bool) : ℝ :=
  c15Prob (fun w ↦ (c15Target w == y) && (w.2 == b)) / c15MarginalX2 b

/-- Two-step conditional probability `P(Y = y | X₁ = b₁, X₂ = b₂)`. -/
noncomputable def c15CondYGivenX1X2 (y b₁ b₂ : Bool) : ℝ :=
  c15Prob (fun w ↦ (c15Target w == y) && (w.1 == b₁) && (w.2 == b₂)) / c15Prior (b₁, b₂)

/-- Prior entropy `H(Y)`, single-step conditional entropies `H(Y | X₁)` and `H(Y | X₂)`, and
two-step conditional entropy `H(Y | X₁, X₂)` in bits. -/
noncomputable def c15EntropyY : ℝ := shannonEntropyBits c15MarginalY

noncomputable def c15CondEntropyYGivenX1 : ℝ :=
  ∑ b : Bool, c15MarginalX1 b * shannonEntropyBits (fun y ↦ c15CondYGivenX1 y b)

noncomputable def c15CondEntropyYGivenX2 : ℝ :=
  ∑ b : Bool, c15MarginalX2 b * shannonEntropyBits (fun y ↦ c15CondYGivenX2 y b)

noncomputable def c15CondEntropyYGivenX1X2 : ℝ :=
  ∑ w : Bool × Bool, c15Prior w * shannonEntropyBits (fun y ↦ c15CondYGivenX1X2 y w.1 w.2)

private lemma sum_bool_pair_eq (f : Bool × Bool → ℝ) :
    (∑ w : Bool × Bool, f w) =
      f (true, true) + f (true, false) + f (false, true) + f (false, false) := by
  rw [Fintype.sum_prod_type, Fintype.sum_bool, Fintype.sum_bool, Fintype.sum_bool]
  ring

private lemma fair_coin_shannonEntropyBits {p : Bool → ℝ}
    (ht : p true = 1 / 2) (hf : p false = 1 / 2) :
    shannonEntropyBits p = 1 := by
  have hlog2_pos : 0 < Real.log 2 := Real.log_pos (by linarith : (1 : ℝ) < 2)
  have hlog2_ne : Real.log 2 ≠ 0 := ne_of_gt hlog2_pos
  have hhalf : Real.log ((1 : ℝ) / 2) / Real.log 2 = -1 := by
    rw [one_div, Real.log_inv, neg_div, div_self hlog2_ne]
  unfold shannonEntropyBits
  rw [Fintype.sum_bool, ht, hf, hhalf]
  ring

private lemma point_mass_shannonEntropyBits (b₀ : Bool) {p : Bool → ℝ}
    (h : ∀ y : Bool, p y = if y = b₀ then 1 else 0) :
    shannonEntropyBits p = 0 := by
  unfold shannonEntropyBits
  rw [Fintype.sum_bool, h true, h false]
  cases b₀ <;> simp [Real.log_one]

/-- Counterexample C15 Exact Conditional Probability & Shannon Mutual Information Theorem
(Vol. I §1.5, Vol. IV §3):
Under two independent fair bits `(X₁, X₂)` and `Y = X₁ ⊕ X₂`:
1. `X₁, X₂` are genuinely independent fair bits (`P(X₁ = b₁ ∧ X₂ = b₂) = P(X₁ = b₁) P(X₂ = b₂) = 1/4`).
2. Single-step conditional probabilities equal `1/2` on every branch:
   `∀ b : Bool, P(Y = true | X₁ = b) = 1/2` and `P(Y = true | X₂ = b) = 1/2`.
3. Single-step Shannon mutual information / expected entropy reduction is `0` bits:
   `H(Y) = 1`, `H(Y | X₁) = 1`, `H(Y) - H(Y | X₁) = 0` (and `H(Y) - H(Y | X₂) = 0`).
4. Two-step Shannon mutual information / expected entropy reduction is `1` bit:
   `H(Y | X₁, X₂) = 0`, `H(Y) - H(Y | X₁, X₂) = 1`, and second-step gain `H(Y | X₁) - H(Y | X₁, X₂) = 1`. -/
theorem c15_uniform_conditional_prob_and_shannon_mi :
    (∑ w : Bool × Bool, c15Prior w = 1) ∧
    (∀ b₁ b₂ : Bool,
      c15Prob (fun w ↦ (w.1 == b₁) && (w.2 == b₂)) =
        c15MarginalX1 b₁ * c15MarginalX2 b₂) ∧
    (∀ b : Bool,
      c15CondYGivenX1 true b = 1 / 2 ∧
      c15CondYGivenX1 false b = 1 / 2 ∧
      c15CondYGivenX2 true b = 1 / 2 ∧
      c15CondYGivenX2 false b = 1 / 2) ∧
    c15EntropyY = 1 ∧
    c15CondEntropyYGivenX1 = 1 ∧
    c15CondEntropyYGivenX2 = 1 ∧
    c15EntropyY - c15CondEntropyYGivenX1 = 0 ∧
    c15EntropyY - c15CondEntropyYGivenX2 = 0 ∧
    c15CondEntropyYGivenX1X2 = 0 ∧
    c15EntropyY - c15CondEntropyYGivenX1X2 = 1 ∧
    c15CondEntropyYGivenX1 - c15CondEntropyYGivenX1X2 = 1 := by
  have hsum1 : ∑ w : Bool × Bool, c15Prior w = 1 := by
    rw [sum_bool_pair_eq]; unfold c15Prior; ring
  have hX1 : ∀ b : Bool, c15MarginalX1 b = 1 / 2 := by
    intro b; unfold c15MarginalX1 c15Prob; rw [sum_bool_pair_eq]; cases b <;> (simp [c15Prior]; ring)
  have hX2 : ∀ b : Bool, c15MarginalX2 b = 1 / 2 := by
    intro b; unfold c15MarginalX2 c15Prob; rw [sum_bool_pair_eq]; cases b <;> (simp [c15Prior]; ring)
  have hindep : ∀ b₁ b₂ : Bool,
      c15Prob (fun w ↦ (w.1 == b₁) && (w.2 == b₂)) =
        c15MarginalX1 b₁ * c15MarginalX2 b₂ := by
    intro b₁ b₂
    rw [hX1 b₁, hX2 b₂]
    unfold c15Prob
    rw [sum_bool_pair_eq]
    cases b₁ <;> cases b₂ <;> (simp [c15Prior]; ring)
  have hY : c15MarginalY true = 1 / 2 ∧ c15MarginalY false = 1 / 2 := by
    constructor <;>
      (unfold c15MarginalY c15Prob; rw [sum_bool_pair_eq]; simp [c15Target, c15Prior]; ring)
  have hcond : ∀ b : Bool,
      c15CondYGivenX1 true b = 1 / 2 ∧
      c15CondYGivenX1 false b = 1 / 2 ∧
      c15CondYGivenX2 true b = 1 / 2 ∧
      c15CondYGivenX2 false b = 1 / 2 := by
    intro b
    refine ⟨?_, ?_, ?_, ?_⟩
    · unfold c15CondYGivenX1; rw [hX1 b]; unfold c15Prob; rw [sum_bool_pair_eq]
      cases b <;> (simp [c15Target, c15Prior]; ring)
    · unfold c15CondYGivenX1; rw [hX1 b]; unfold c15Prob; rw [sum_bool_pair_eq]
      cases b <;> (simp [c15Target, c15Prior]; ring)
    · unfold c15CondYGivenX2; rw [hX2 b]; unfold c15Prob; rw [sum_bool_pair_eq]
      cases b <;> (simp [c15Target, c15Prior]; ring)
    · unfold c15CondYGivenX2; rw [hX2 b]; unfold c15Prob; rw [sum_bool_pair_eq]
      cases b <;> (simp [c15Target, c15Prior]; ring)
  have hHY : c15EntropyY = 1 := fair_coin_shannonEntropyBits hY.1 hY.2
  have hHY_X1 : c15CondEntropyYGivenX1 = 1 := by
    unfold c15CondEntropyYGivenX1
    rw [Fintype.sum_bool, hX1 true, hX1 false,
      fair_coin_shannonEntropyBits (p := fun y ↦ c15CondYGivenX1 y true)
        (hcond true).1 (hcond true).2.1,
      fair_coin_shannonEntropyBits (p := fun y ↦ c15CondYGivenX1 y false)
        (hcond false).1 (hcond false).2.1]
    ring
  have hHY_X2 : c15CondEntropyYGivenX2 = 1 := by
    unfold c15CondEntropyYGivenX2
    rw [Fintype.sum_bool, hX2 true, hX2 false,
      fair_coin_shannonEntropyBits (p := fun y ↦ c15CondYGivenX2 y true)
        (hcond true).2.2.1 (hcond true).2.2.2,
      fair_coin_shannonEntropyBits (p := fun y ↦ c15CondYGivenX2 y false)
        (hcond false).2.2.1 (hcond false).2.2.2]
    ring
  have hcond12 : ∀ b₁ b₂ y : Bool,
      c15CondYGivenX1X2 y b₁ b₂ = if y = xor b₁ b₂ then 1 else 0 := by
    intro b₁ b₂ y
    unfold c15CondYGivenX1X2 c15Prob
    rw [sum_bool_pair_eq]
    cases b₁ <;> cases b₂ <;> cases y <;> simp [c15Target, c15Prior]
  have hHY_X1X2 : c15CondEntropyYGivenX1X2 = 0 := by
    unfold c15CondEntropyYGivenX1X2
    rw [sum_bool_pair_eq,
      point_mass_shannonEntropyBits (xor true true) (hcond12 true true),
      point_mass_shannonEntropyBits (xor true false) (hcond12 true false),
      point_mass_shannonEntropyBits (xor false true) (hcond12 false true),
      point_mass_shannonEntropyBits (xor false false) (hcond12 false false)]
    ring
  exact ⟨hsum1, hindep, hcond, hHY, hHY_X1, hHY_X2, by linarith, by linarith,
    hHY_X1X2, by linarith, by linarith⟩

end DisagreementAndC15

/-- Policy-independent sufficiency is exactly a nonempty, singleton answer image; its
entailment half is the image/preimage Galois equivalence, with no reference to a policy. -/
theorem policy_sufficiency_galois_equivalence {W Y : Type*} (C : Set W) (A : W → Y) :
    (C.Nonempty ∧ (A '' C).Subsingleton) ↔
      ∃ y, C.Nonempty ∧ C ⊆ A ⁻¹' {y} := by
  constructor
  · rintro ⟨⟨w, hw⟩, hsingle⟩
    exact ⟨A w, ⟨w, hw⟩, fun v hv ↦ hsingle ⟨v, hv, rfl⟩ ⟨w, hw, rfl⟩⟩
  · rintro ⟨y, hne, hsub⟩
    refine ⟨hne, ?_⟩
    rintro _ ⟨u, hu, rfl⟩ _ ⟨v, hv, rfl⟩
    exact (hsub hu).trans (hsub hv).symm

/-- Lemma 2.1a as an equivalence: conservatively adjoining a guarded certificate is
equivalent to its validity on the common-world guarded fiber. Feasibility is explicit. -/
theorem guarded_certificate_conservative_iff {W Y : Type*}
    (C G : Set W) (f : W → Y) (v : Y) :
    ((C ∩ G).Nonempty ∧ C ∩ {w | w ∈ G → f w = v} = C) ↔
      ((C ∩ G).Nonempty ∧ ∀ w ∈ C ∩ G, f w = v) := by
  constructor
  · rintro ⟨hne, heq⟩
    exact ⟨hne, fun w hw ↦ ((heq.symm ▸ hw.1 : w ∈ C ∩ {w | w ∈ G → f w = v}).2) hw.2⟩
  · rintro ⟨hne, hall⟩
    exact ⟨hne, Set.inter_eq_self_of_subset_left (fun w hw hg ↦ hall w ⟨hw, hg⟩)⟩

/-- Corollary 1a: a greater-count world excludes only `k`; two distinct-count worlds
exclude every exact issuance. The singleton `k+1` witness is proved in GaloisBelnap. -/
theorem policy_exact_count_exclusion {W : Type*} (C : Set W) (count : W → ℕ) (k : ℕ) :
    ((∃ w ∈ C, k < count w) → ¬ (∀ w ∈ C, count w = k)) ∧
    ((∃ u ∈ C, ∃ v ∈ C, count u ≠ count v) →
      ∀ c, ¬ (∀ w ∈ C, count w = c)) := by
  refine ⟨fun h ↦ ((cor1a_exact_count_exclusion_vs_nonuniqueness C count k).1 h).1, ?_⟩
  rintro ⟨u, hu, v, hv, hne⟩ c hall
  exact hne ((hall u hu).trans (hall v hv).symm)

/-- C23: predicate-level modality cannot be recovered by one record-level bit. -/
theorem predicate_modalities_not_record_stamp :
    ∀ stamp : Bool, (Finset.univ.filter (fun _ : Bool ↦ stamp = true)) ≠
      ({true} : Finset Bool) := by decide

/-- C24: activity identity, recurrence slots, and weekday projections have different counts. -/
theorem typed_activity_slot_day_counts :
    let slots : Finset (Bool × ℕ) := {(false, 2), (false, 4), (true, 2)}
    (slots.image Prod.fst).card = 2 ∧ slots.card = 3 ∧
      (slots.image Prod.snd).card = 2 := by decide

/-- C25: the delivered difference is fixed while the open-container difference varies. -/
theorem payload_value_not_open_scope_answer :
    (Finset.univ.image (fun _ : Bool ↦ (4 : ℕ) - 1)) = {3} ∧
    (Finset.univ.image (fun hidden : Bool ↦ (if hidden then 9 else 4 : ℕ) - 1)) =
      {3, 8} := by decide

/-- C26: independent marginals invent `(2,5)`; common-world differences remain `{1,2}`
and preserve the separate unresolved operand in `(2,none)`. -/
theorem independent_marginalization_loses_joint_bindings :
    let rows : Finset (ℕ × Option ℕ) := {(2, none), (3, some 5), (4, some 5)}
    2 ∈ rows.image Prod.fst ∧ some 5 ∈ rows.image Prod.snd ∧
      (2, some 5) ∉ rows ∧ (2, none) ∈ rows ∧
      ((rows.filter (fun row ↦ row.2.isSome)).image
        (fun row ↦ row.2.getD 0 - row.1)) = {1, 2} := by decide

/-- C27 reader tokens carry operand identities. Certificate tokens are accepted only after
both labeled operands have been replayed from the full page, before attention truncation. -/
inductive LabeledXorToken where
  | left : Bool → LabeledXorToken
  | right : Bool → LabeledXorToken
  | certificate : Bool → LabeledXorToken
  deriving DecidableEq

def labeledXorReader (full visible : List LabeledXorToken) : Option Bool :=
  match visible with
  | .certificate c :: _ =>
    if ∃ x y : Bool, .left x ∈ full ∧ .right y ∈ full ∧ c = xor x y then some c else none
  | .left x :: .right y :: _ => some (xor x y)
  | _ => none

/-- Explicit non-vacuous replay: the same bit repeated has the same label and cannot
masquerade as the second operand. The two attention lengths give successes `1/2,0,1`. -/
theorem labeled_operand_replay_attention (x y : Bool) :
    let raw := [LabeledXorToken.left x, .right y]
    let duplicate := [LabeledXorToken.left x, .left x, .right y]
    let certified := [LabeledXorToken.certificate (xor x y), .left x, .right y]
    labeledXorReader raw (raw.take 1) = none ∧
      labeledXorReader raw (raw.take 2) = some (xor x y) ∧
      labeledXorReader duplicate (duplicate.take 1) = none ∧
      labeledXorReader duplicate (duplicate.take 2) = none ∧
      labeledXorReader certified (certified.take 1) = some (xor x y) ∧
      labeledXorReader certified (certified.take 2) = some (xor x y) := by
  dsimp [labeledXorReader]
  simp

/-- The falsified certificate fails full-page replay, even when it is the first token. -/
theorem labeled_xor_rejects_forged_certificate (x y : Bool) :
    let forged := [LabeledXorToken.certificate (!(xor x y)), .left x, .right y]
    labeledXorReader forged (forged.take 1) = none := by
  cases x <;> cases y <;> decide

/-- Exact expected success for the uniformly chosen attention lengths one and two. -/
noncomputable def labeledReaderSuccessRate (page : List LabeledXorToken) (target : Bool) : ℝ :=
  ((if labeledXorReader page (page.take 1) = some target then 1 else 0) +
    (if labeledXorReader page (page.take 2) = some target then 1 else 0)) / 2

theorem labeled_operand_replay_success_rates (x y : Bool) :
    labeledReaderSuccessRate [.left x, .right y] (xor x y) = 1 / 2 ∧
      labeledReaderSuccessRate [.left x, .left x, .right y] (xor x y) = 0 ∧
      labeledReaderSuccessRate [.certificate (xor x y), .left x, .right y] (xor x y) = 1 := by
  have h := labeled_operand_replay_attention x y
  dsimp only at h
  simp only [labeledReaderSuccessRate, h.1, h.2.1, h.2.2.1, h.2.2.2.1,
    h.2.2.2.2.1, h.2.2.2.2.2]
  norm_num

end AlayaFormal.Epistemic

end
