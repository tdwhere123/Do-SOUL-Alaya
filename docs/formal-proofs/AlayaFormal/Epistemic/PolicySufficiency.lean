module

public import Mathlib.Data.Finset.Card
public import Mathlib.Data.Finset.Powerset
public import Mathlib.Data.Fintype.Card
public import Mathlib.Data.Fintype.BigOperators
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Fintype.Prod
public import Mathlib.Algebra.BigOperators.Group.Finset.Basic
public import Mathlib.Tactic.Ring

@[expose] public section

/-!
# Policy-Independent Evidential Sufficiency and Terminal Verification Cost Separations

Formalizes Volume I §1.4–§1.5 and Volume III §I.2 (§B.1–§B.2):
- **Theorem 1(1)**: Policy-independent soundness `π ⁻¹' {D} ⊆ Ω_ev(D)`, sufficiency-to-signal
  implication, Counterexample C18, and 3-way fiber coincidence equivalence.
- **Theorem 1(2a)**: Coordinate-literal model `1` vs `h` separation, including the unconditional
  parity subcube-partition lower bound forcing full cost `h` on at least one positive world `ω⁺ ≠ 0^h`.
- **Theorem 1(2b)**: Two-source block equality `1`-bit signal vs `hB`-bit rectangular evidence
  lower bound across arbitrary binary payload encodings (`List Bool`).
- **§1.5 & Counterexample C15**: Pairwise disagreement separation equivalence and XOR non-submodularity.
-/

namespace AlayaFormal.Epistemic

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

/-- Counterexample C15: Two-bit XOR completion utility has zero single-step marginal gain from `∅`
yet jumps to `1` on `{0, 1}`, violating submodularity (`f({0,1}) + f(∅) > f({0}) + f({1})`). -/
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

end DisagreementAndC15

end AlayaFormal.Epistemic

end
