module

public import AlayaFormal.Stage4Reconstruction.MeteredIncrementalClosureFlow

@[expose] public section

namespace AlayaFormal.Stage5FrontierClosures.CapacitatedSubgraphSelection

/-!
Volume III §8.5(2), §9.10(2). Bundles carry their entire prerequisite closure.
A page pays once for each physical atom and earns once for each covered obligation.
-/

open Finset

structure Selection (U G O : Type) where
  bytes : U → ℕ
  slots : U → ℕ
  atoms : G → Finset U
  obligations : Finset O
  alternatives : O → Finset G
  reward : O → ℕ

variable {U G O : Type}

def spend (b : U → ℕ) (Z : Finset U) := ∑ u ∈ Z, b u

def Fits (I : Selection U G O) (B K : ℕ) (Z : Finset U) :=
  spend I.bytes Z ≤ B ∧ spend I.slots Z ≤ K

instance (I : Selection U G O) (B K : ℕ) (Z : Finset U) : Decidable (Fits I B K Z) := by
  unfold Fits
  infer_instance

def value [DecidableEq U] (I : Selection U G O) (Z : Finset U) :=
  ∑ o ∈ I.obligations, if ∃ g ∈ I.alternatives o, I.atoms g ⊆ Z then I.reward o else 0

def optimum [DecidableEq U] [Fintype U] (I : Selection U G O) (B K : ℕ) :=
  (univ.filter (Fits I B K)).sup (value I)

theorem le_optimum [DecidableEq U] [Fintype U] (I : Selection U G O) {B K : ℕ}
    {Z : Finset U} (hz : Fits I B K Z) : value I Z ≤ optimum I B K :=
  le_sup (f := value I) (mem_filter.mpr ⟨mem_univ _, hz⟩)

theorem optimum_le [DecidableEq U] [Fintype U] (I : Selection U G O) {B K v : ℕ}
    (h : ∀ Z, Fits I B K Z → value I Z ≤ v) : optimum I B K ≤ v :=
  Finset.sup_le fun Z hz => h Z (mem_filter.mp hz).2

/-- Sets encode the Boolean x and y variables. A covered obligation requires
at least one selected proof, irrespective of the number of alternatives. -/
def Admissible (I : Selection U G O) (Z : Finset U) (X : Finset G) (Y : Finset O) :=
  (∀ g ∈ X, I.atoms g ⊆ Z) ∧ Y ⊆ I.obligations ∧
    ∀ o ∈ Y, ∃ g ∈ I.alternatives o, g ∈ X

theorem saturated_selection [DecidableEq U] [Fintype G] (I : Selection U G O) (Z : Finset U) :
    IsGreatest {v | ∃ X Y, Admissible I Z X Y ∧ v = ∑ o ∈ Y, I.reward o} (value I Z) := by
  let X := univ.filter fun g => I.atoms g ⊆ Z
  let Y := I.obligations.filter fun o => ∃ g ∈ I.alternatives o, I.atoms g ⊆ Z
  have eq : value I Z = ∑ o ∈ Y, I.reward o := (sum_filter _ _).symm
  constructor
  · refine ⟨X,Y,⟨fun _ hg => (mem_filter.mp hg).2, filter_subset _ _, ?_⟩,eq⟩
    intro o ho
    obtain ⟨g,hg,ha⟩ := (mem_filter.mp ho).2
    exact ⟨g,hg,mem_filter.mpr ⟨mem_univ _,ha⟩⟩
  · rintro v ⟨X',Y',⟨hx,hy,hcov⟩,rfl⟩
    rw [eq]
    apply sum_le_sum_of_subset
    intro o ho
    obtain ⟨g,hg,hm⟩ := hcov o ho
    exact mem_filter.mpr ⟨hy ho,g,hg,hx g hm⟩

/-! ## K2. OR multipliers and the R2/R3 cut certificate -/

section Dual

variable [DecidableEq U] [Fintype U] [DecidableEq G] [Fintype G]

def bundleWeight {R : Type} [AddCommMonoid R] (I : Selection U G O) (μ : O → R) (g : G) :=
  ∑ o ∈ I.obligations, if g ∈ I.alternatives o then μ o else 0

noncomputable def closureScore (I : Selection U G O) (l : ℝ) (D : G → ℝ) (Z : Finset U) :=
  (∑ g, if I.atoms g ⊆ Z then D g else 0) - l * spend I.bytes Z

noncomputable def innerMax (I : Selection U G O) (l : ℝ) (D : G → ℝ) :=
  univ.sup' univ_nonempty (closureScore I l D)

noncomputable def dual (I : Selection U G O) (B : ℕ) (l : ℝ) (μ : O → ℝ) :=
  l * B + (∑ o ∈ I.obligations, max 0 ((I.reward o : ℝ) - μ o)) +
    innerMax I l (bundleWeight I μ)

theorem k2_or_aware_lagrangian_dual_bound (I : Selection U G O) {B : ℕ} {l : ℝ}
    {μ : O → ℝ} (hl : 0 ≤ l) (hm : ∀ o, 0 ≤ μ o) {Z : Finset U}
    (hb : spend I.bytes Z ≤ B) : (value I Z : ℝ) ≤ dual I B l μ := by
  let pay := fun (o : O) (g : G) =>
    if I.atoms g ⊆ Z then (if g ∈ I.alternatives o then μ o else 0) else 0
  have pos (o : O) (g : G) : 0 ≤ pay o g := by
    unfold pay
    split_ifs <;> first | exact le_rfl | exact hm o
  have hval : (value I Z : ℝ) ≤
      (∑ o ∈ I.obligations, max 0 ((I.reward o : ℝ) - μ o)) +
        ∑ o ∈ I.obligations, ∑ g, pay o g := by
    rw [value, Nat.cast_sum, ← sum_add_distrib]
    refine sum_le_sum fun o _ => ?_
    split
    · next h =>
        obtain ⟨g, hg, ha⟩ := h
        have hpay := single_le_sum (fun g _ => pos o g) (mem_univ g)
        rw [show pay o g = μ o by simp [pay, hg, ha]] at hpay
        linarith [le_max_right (0 : ℝ) ((I.reward o : ℝ) - μ o)]
    · simpa only [Nat.cast_zero] using add_nonneg
        (le_max_left (0 : ℝ) ((I.reward o : ℝ) - μ o)) (sum_nonneg fun g _ => pos o g)
  rw [sum_comm (s := I.obligations) (t := univ)] at hval
  have eq (g : G) : (∑ o ∈ I.obligations, pay o g) =
      if I.atoms g ⊆ Z then bundleWeight I μ g else 0 := by
    by_cases h : I.atoms g ⊆ Z <;> simp [pay, h, bundleWeight]
  simp_rw [eq] at hval
  have hi : closureScore I l (bundleWeight I μ) Z ≤ innerMax I l (bundleWeight I μ) :=
    le_sup' _ (mem_univ Z)
  have hcost := mul_le_mul_of_nonneg_left (show (spend I.bytes Z : ℝ) ≤ B by exact_mod_cast hb) hl
  unfold closureScore at hi
  unfold dual
  linarith

end Dual

section Network

open AlayaFormal.Stage4Reconstruction.MeteredIncrementalClosureFlow

variable {m n : ℕ} (I : Selection (Fin n) (Fin m) O)

/-- Absorb the price into the per-atom charges. This also represents zero price,
while R2's own positive multiplier stays equal to one. -/
def pricedNetwork (L : ℕ) : Network m n where
  b u := L * I.bytes u
  prereq _ := ∅
  C := I.atoms
  q := 1
  positive := by decide

def solvingCut (L : ℕ) (D : Fin m → ℕ) :=
  let a := pricedNetwork I L
  let idx := completeIndex a
  let f := (augmentToMaxFlow a idx D emptyTable).flow
  (computeSinkReachable a idx D f)ᶜ

def minCutVal (L : ℕ) (D : Fin m → ℕ) :=
  cutCap (cap (pricedNetwork I L) D) (solvingCut I L D)

theorem inner_complement (L : ℕ) (D : Fin m → ℕ) (Z : Finset (Fin n)) :
    closureScore I L (fun g => D g) Z =
      (∑ g, (D g : ℝ)) - cost (pricedNetwork I L) D Z := by
  have h : (∑ g, if I.atoms g ⊆ Z then (D g : ℝ) else 0) +
      rent (pricedNetwork I L) D Z = ∑ g, (D g : ℝ) := by
    rw [rent, Nat.cast_sum, ← sum_add_distrib]
    refine sum_congr rfl fun g _ => ?_
    by_cases hg : I.atoms g ⊆ Z <;> simp [pricedNetwork, hg]
  have hp : price (pricedNetwork I L) Z = L * spend I.bytes Z := by
    simp [price, pricedNetwork, spend, mul_sum]
  rw [closureScore, cost, hp, Nat.cast_add, Nat.cast_mul]
  linarith

/-- A common denominator t represents arbitrary nonnegative rational prices.
The residual sink complement is exactly the cut computed by R3. -/
theorem k2_inner_max_closure_eq_r2_mincut (L : ℕ) (D : Fin m → ℕ) {t : ℕ} (ht : 0 < t) :
    innerMax I ((L : ℝ) / t) (fun g => (D g : ℝ) / t) =
      ((∑ g, (D g : ℝ)) - minCutVal I L D) / t := by
  let a := pricedNetwork I L
  have hcut : GreatestCut (cap a D) (solvingCut I L D) :=
    (r3_executable_solution a (completeIndex a) D).2.2.1
  obtain ⟨_, eq, le⟩ := r2_min_cut_reduction a hcut.1 0
  simp only [zero_add] at eq le
  have scale (Z : Finset (Fin n)) :
      closureScore I ((L : ℝ) / t) (fun g => (D g : ℝ) / t) Z =
        ((∑ g, (D g : ℝ)) - cost a D Z) / t := by
    rw [show a = pricedNetwork I L from rfl, ← inner_complement]
    unfold closureScore
    rw [sub_div, sum_div, div_mul_eq_mul_div]
    congr 1
    refine sum_congr rfl fun g _ => ?_
    split <;> simp
  have ht' : 0 < (t : ℝ) := by exact_mod_cast ht
  unfold innerMax minCutVal
  apply le_antisymm
  · refine sup'_le _ _ fun Z _ => ?_
    rw [scale]
    apply div_le_div_of_nonneg_right _ ht'.le
    apply sub_le_sub_left
    exact_mod_cast le Z (fun _ _ => empty_subset _)
  · apply le_sup'_of_le _ (mem_univ (units (solvingCut I L D)))
    rw [scale, ← eq]

/-- Integer numerator, suitable for exact execution before division by t. -/
def upperNumerator (B L t : ℕ) (M : O → ℕ) : ℤ :=
  let D := bundleWeight I M
  (L : ℤ) * B + (∑ o ∈ I.obligations, max 0 ((I.reward o : ℤ) * t - M o)) +
    ((∑ g, (D g : ℤ)) - minCutVal I L D)

theorem k2_executable_overflow_gap (B K L : ℕ) {t : ℕ} (ht : 0 < t)
    (M : O → ℕ) (inc : Finset (Fin n)) :
    ((optimum I B K : ℝ) - value I inc) ≤
      (upperNumerator I B L t M : ℝ) / t - value I inc := by
  have ht' : 0 < (t : ℝ) := by exact_mod_cast ht
  let μ := fun o => (M o : ℝ) / t
  have hD : bundleWeight I μ = fun g => ((bundleWeight I M g : ℕ) : ℝ) / t := by
    funext g
    rw [bundleWeight, bundleWeight, Nat.cast_sum, sum_div]
    refine sum_congr rfl fun o _ => ?_
    by_cases h : g ∈ I.alternatives o <;> simp [μ, h]
  have ho (o : O) : max 0 ((I.reward o : ℝ) - μ o) =
      max 0 ((I.reward o : ℝ) * t - M o) / t := by
    rw [← max_div_div_right ht'.le, zero_div, sub_div, mul_div_cancel_right₀ _ ht'.ne']
  have heq : dual I B ((L : ℝ) / t) μ = (upperNumerator I B L t M : ℝ) / t := by
    rw [dual, hD, k2_inner_max_closure_eq_r2_mincut I L _ ht]
    simp_rw [ho]
    unfold upperNumerator
    push_cast
    rw [add_div, add_div, sum_div, div_mul_eq_mul_div]
  rw [← heq]
  apply sub_le_sub_right
  let pages := univ.filter (Fits I B K)
  have ne : pages.Nonempty := ⟨∅, by simp [pages, Fits, spend]⟩
  obtain ⟨Z, hz, hmax⟩ := exists_max_image pages (value I) ne
  have le : optimum I B K ≤ value I Z := Finset.sup_le hmax
  apply (show (optimum I B K : ℝ) ≤ value I Z by exact_mod_cast le).trans
  exact k2_or_aware_lagrangian_dual_bound I (by positivity)
    (fun o => by unfold μ; positivity) (mem_filter.mp hz).2.1

/-- Feasibility places the incumbent below OPT, so the executable certificate
bounds a nonnegative loss even when the incumbent is already optimal. -/
theorem k2_fitted_incumbent_overflow_gap (B K L : ℕ) {t : ℕ} (ht : 0 < t)
    (M : O → ℕ) (inc : Finset (Fin n)) (hinc : Fits I B K inc) :
    0 ≤ (optimum I B K : ℝ) - value I inc ∧
    (optimum I B K : ℝ) - value I inc ≤ (upperNumerator I B L t M : ℝ) / t - value I inc ∧
    0 ≤ (upperNumerator I B L t M : ℝ) / t - value I inc := by
  have lo : 0 ≤ (optimum I B K : ℝ) - value I inc :=
    sub_nonneg.mpr (by exact_mod_cast le_optimum I hinc)
  have hi := k2_executable_overflow_gap I B K L ht M inc
  exact ⟨lo, hi, lo.trans hi⟩

end Network

/-- Two proofs of the same obligation share the same byte. A positive
multiplier may overcount the disjunction, while zero prices give a tight
certificate here. The numerical upper bounds execute the R3 network. -/
def redundant : Selection (Fin 1) (Fin 2) (Fin 1) where
  bytes _ := 1
  slots _ := 0
  atoms _ := {0}
  obligations := univ
  alternatives _ := univ
  reward _ := 3

set_option maxRecDepth 8192 in
set_option maxHeartbeats 1000000 in
theorem k2_redundant_proofs_certificate :
    optimum redundant 1 0 = 3 ∧ value redundant ∅ = 0 ∧
    upperNumerator redundant 1 1 1 (fun _ => 2) = 5 ∧
    upperNumerator redundant 1 0 1 (fun _ => 0) = 3 := by
  decide +kernel

/-! ## K1. Exact parametric envelope on the complete uniform hypergraph -/

def uniformInstance (k : ℕ) :
    Selection (Fin (2*k)) (Finset (Fin (2*k))) (Finset (Fin (2*k))) where
  bytes _ := 1
  slots _ := 0
  atoms := id
  obligations := univ.powersetCard k
  alternatives g := {g}
  reward _ := 1

theorem covered_subsets [DecidableEq U] [Fintype U] (Z : Finset U) (k : ℕ) :
    (∑ g ∈ univ.powersetCard k, if g ⊆ Z then 1 else 0 : ℕ) = Z.card.choose k := by
  have eq : ((univ.powersetCard k).filter fun g => g ⊆ Z) = Z.powersetCard k := by
    ext g
    simp [mem_powersetCard, and_comm]
  rw [sum_boole, eq, card_powersetCard, Nat.cast_id]

theorem uniform_value (k : ℕ) (Z : Finset (Fin (2*k))) :
    value (uniformInstance k) Z = Z.card.choose k := by
  simpa [value, uniformInstance] using covered_subsets Z k

noncomputable def penalized [DecidableEq U] (I : Selection U G O) (l : ℝ) (Z : Finset U) :=
  (value I Z : ℝ) - l * spend I.bytes Z

noncomputable def envelope [DecidableEq U] [Fintype U] (I : Selection U G O) (B : ℕ) :=
  ⨅ l : {l : ℝ // 0 ≤ l}, l.val * B + univ.sup' univ_nonempty (penalized I l.val)

theorem choose_chord {m n k : ℕ} (hk : 0 < k) (hm : m ≤ n) :
    m.choose k * n ≤ n.choose k * m := by
  by_cases h : m = 0
  · simp [h, Nat.choose_eq_zero_of_lt hk]
  induction n, hm using Nat.le_induction with
  | base => exact le_rfl
  | succ n mn ih =>
    have step : n.choose k * (n+1) ≤ (n+1).choose k * n := by
      rw [Nat.choose_mul_succ_eq]
      exact Nat.mul_le_mul_left _ (by omega)
    apply Nat.le_of_mul_le_mul_right _ (show 0 < n by omega)
    calc
      _ = (m.choose k * n) * (n+1) := by ring
      _ ≤ (n.choose k * m) * (n+1) := Nat.mul_le_mul_right _ ih
      _ = (n.choose k * (n+1)) * m := by ring
      _ ≤ ((n+1).choose k * n) * m := Nat.mul_le_mul_right _ step
      _ = _ := by ring

theorem k1_concave_envelope_gap_general (k : ℕ) (hk : 1 ≤ k) :
    optimum (uniformInstance k) k 0 = 1 ∧
    envelope (uniformInstance k) k = ((2*k).choose k : ℝ) / 2 := by
  constructor
  · apply le_antisymm
    · refine optimum_le _ fun Z hz => ?_
      have h : Z.card ≤ k := by simpa [spend, uniformInstance] using hz.1
      rw [uniform_value]
      simpa using Nat.choose_le_choose k h
    · obtain ⟨Z, _, hc⟩ := exists_subset_card_eq (show k ≤ (univ : Finset (Fin (2*k))).card by
        simp; omega)
      have hf : Fits (uniformInstance k) k 0 Z := by simp [Fits, spend, uniformInstance, hc]
      simpa only [uniform_value, hc, Nat.choose_self] using le_optimum _ hf
  let C : ℝ := (2*k).choose k
  let f := fun l : {x : ℝ // 0 ≤ x} =>
    l.val * k + univ.sup' univ_nonempty (penalized (uniformInstance k) l.val)
  have cost (Z : Finset (Fin (2*k))) : spend (uniformInstance k).bytes Z = Z.card := by
    simp [spend, uniformInstance]
  have low (l : {x : ℝ // 0 ≤ x}) : C / 2 ≤ f l := by
    have hem := le_sup' (penalized (uniformInstance k) l.val) (mem_univ ∅)
    have hall := le_sup' (penalized (uniformInstance k) l.val) (mem_univ univ)
    rw [penalized, uniform_value, cost, card_empty, Nat.choose_eq_zero_of_lt hk] at hem
    rw [penalized, uniform_value, cost, card_univ, Fintype.card_fin] at hall
    change C - l.val * ((2*k : ℕ) : ℝ) ≤ _ at hall
    push_cast at hem hall
    unfold f
    linarith
  let l : {x : ℝ // 0 ≤ x} := ⟨C / (2*k), by unfold C; positivity⟩
  have hk' : 0 < (k : ℝ) := by exact_mod_cast hk
  have zero : univ.sup' univ_nonempty (penalized (uniformInstance k) l.val) ≤ 0 := by
    refine sup'_le _ _ fun Z _ => ?_
    rw [penalized, uniform_value, cost, sub_nonpos]
    change (Z.card.choose k : ℝ) ≤ C / (2*k) * Z.card
    rw [div_mul_eq_mul_div, le_div_iff₀ (by positivity)]
    have hz : Z.card ≤ 2*k := by simpa using Z.card_le_univ
    unfold C
    exact_mod_cast choose_chord hk hz
  have hprice : l.val * k = C / 2 := by
    change C / (2*k) * k = C / 2
    field_simp
  have : Nonempty {x : ℝ // 0 ≤ x} := ⟨l⟩
  change iInf f = C / 2
  refine le_antisymm ((ciInf_le (f := f) ?_ l).trans ?_) (le_ciInf low)
  · exact ⟨C / 2, by rintro _ ⟨p, rfl⟩; exact low p⟩
  · unfold f
    linarith

theorem c100a_eight_atom_gap_35_vs_1 :
    optimum (uniformInstance 4) 4 0 = 1 ∧ envelope (uniformInstance 4) 4 = 35 := by
  obtain ⟨h, e⟩ := k1_concave_envelope_gap_general 4 (by decide)
  refine ⟨h, ?_⟩
  rw [e, show (2*4 : ℕ).choose 4 = 70 by decide]
  norm_num

/-! ## K1. Clique and decoys -/

abbrev Page (k : ℕ) := Finset (Fin (k+1) ⊕ Fin k)
abbrev Bundle (k : ℕ) := Finset (Fin (k+1)) ⊕ Fin k

def cliqueDecoyInstance (k c_dec : ℕ) :
    Selection (Fin (k+1) ⊕ Fin k) (Bundle k) (Bundle k) where
  bytes _ := 1
  slots _ := 0
  atoms
    | .inl g => g.disjSum ∅
    | .inr j => {Sum.inr j}
  obligations := (univ.powersetCard 2).disjSum univ
  alternatives g := {g}
  reward
    | .inl _ => 1
    | .inr _ => c_dec

def cliqueReward (c m d : ℕ) := m.choose 2 + d * c

theorem clique_value {k c : ℕ} (Z : Page k) :
    value (cliqueDecoyInstance k c) Z = cliqueReward c Z.toLeft.card Z.toRight.card := by
  rw [value, show (cliqueDecoyInstance k c).obligations =
    (univ.powersetCard 2).disjSum univ from rfl, sum_disjSum]
  simp only [cliqueDecoyInstance, mem_singleton, exists_eq_left, disjSum_subset, empty_subset, and_true,
    singleton_subset_iff, ← mem_toRight]
  rw [covered_subsets, sum_ite_mem univ Z.toRight (fun _ => c)]
  simp [cliqueReward]

theorem clique_fits {k c : ℕ} (Z : Page k) :
    Fits (cliqueDecoyInstance k c) k 0 Z ↔ Z.toLeft.card + Z.toRight.card ≤ k := by
  simp [Fits, spend, cliqueDecoyInstance, card_toLeft_add_card_toRight]

noncomputable def cliqueScore (l : ℝ) (m : ℕ) :=
  (m : ℝ) * (m-1) / 2 - l * m

/-- Both endpoints maximize at equality. On either side only one survives. -/
theorem k1_clique_parametric_strictly_convex {k m : ℕ} {l : ℝ} (hm : m ≤ k+1) :
    (∀ i ≤ k+1, cliqueScore l i ≤ cliqueScore l m) ↔
      (m = 0 ∧ (k : ℝ)/2 ≤ l) ∨ (m = k+1 ∧ l ≤ (k : ℝ)/2) := by
  have kp : 0 < (k : ℝ)+1 := by positivity
  constructor
  · intro h
    have h0 := h 0 (by omega)
    have he := h (k+1) le_rfl
    unfold cliqueScore at h0 he
    push_cast at h0 he
    by_cases hz : m = 0
    · left
      refine ⟨hz, ?_⟩
      subst m
      push_cast at he
      by_contra! hlt
      nlinarith [mul_pos kp (sub_pos.mpr hlt)]
    by_cases hf : m = k+1
    · right
      refine ⟨hf, ?_⟩
      subst m
      push_cast at h0
      by_contra! hlt
      nlinarith [mul_pos kp (sub_pos.mpr hlt)]
    have mp : 0 < (m : ℝ) := by exact_mod_cast Nat.pos_of_ne_zero hz
    have mg : (m : ℝ) < (k : ℝ)+1 := by exact_mod_cast lt_of_le_of_ne hm hf
    have hl : l ≤ ((m : ℝ)-1)/2 := by
      by_contra! hlt
      nlinarith [mul_pos mp (sub_pos.mpr hlt)]
    exfalso
    nlinarith [mul_pos (sub_pos.mpr mg) (show 0 < ((k : ℝ)+m)/2 - l by linarith)]
  · rintro (⟨rfl, hl⟩ | ⟨rfl, hl⟩) i hi <;> unfold cliqueScore <;> push_cast
    · have hi' : (i : ℝ) ≤ (k : ℝ)+1 := by exact_mod_cast hi
      nlinarith [mul_nonneg (Nat.cast_nonneg (α := ℝ) i) (show 0 ≤ l - ((i : ℝ)-1)/2 by linarith)]
    · have hi' : (i : ℝ) ≤ (k : ℝ)+1 := by exact_mod_cast hi
      nlinarith [mul_nonneg (sub_nonneg.mpr hi') (show 0 ≤ ((k : ℝ)+i)/2 - l by linarith)]

theorem clique_penalty {k c : ℕ} (l : ℝ) (Z : Page k) :
    penalized (cliqueDecoyInstance k c) l Z =
      cliqueScore l Z.toLeft.card + Z.toRight.card * ((c : ℝ) - l) := by
  have hb : spend (cliqueDecoyInstance k c).bytes Z = Z.toLeft.card + Z.toRight.card := by
    simp [spend, cliqueDecoyInstance, card_toLeft_add_card_toRight]
  rw [penalized, hb, clique_value, cliqueReward, Nat.cast_add, Nat.cast_choose_two]
  unfold cliqueScore
  push_cast
  ring

theorem k1_feasible_parametric_breakpoint_empty {k c : ℕ} (hc : 2*c < k)
    {l : ℝ} {Z : Page k} (hz : Z.card ≤ k)
    (h : ∀ W, penalized (cliqueDecoyInstance k c) l W ≤
      penalized (cliqueDecoyInstance k c) l Z) : Z = ∅ := by
  have card := card_toLeft_add_card_toRight (u := Z)
  have hmax (i : ℕ) (hi : i ≤ k+1) : cliqueScore l i ≤ cliqueScore l Z.toLeft.card := by
    obtain ⟨S, _, hs⟩ := exists_subset_card_eq
      (show i ≤ (univ : Finset (Fin (k+1))).card by simpa using hi)
    have hp := h (S.disjSum Z.toRight)
    rw [clique_penalty, clique_penalty, toLeft_disjSum, toRight_disjSum, hs] at hp
    exact le_of_add_le_add_right hp
  obtain ⟨hm, hl⟩ | ⟨hm, _⟩ :=
    (k1_clique_parametric_strictly_convex (k := k) (by omega)).mp hmax
  · have he := h ∅
    rw [clique_penalty, clique_penalty, hm] at he
    have emptyCard := card_toLeft_add_card_toRight (u := (∅ : Page k))
    rw [card_empty] at emptyCard
    rw [show (∅ : Page k).toLeft.card = 0 by omega, show (∅ : Page k).toRight.card = 0 by omega,
      Nat.cast_zero, zero_mul, add_zero] at he
    have hc' : (2 : ℝ)*c < k := by exact_mod_cast hc
    apply card_eq_zero.mp
    by_contra hne
    have hpos : 0 < (Z.toRight.card : ℝ) := by exact_mod_cast (show 0 < Z.toRight.card by omega)
    linarith [mul_neg_of_pos_of_neg hpos (show (c : ℝ) - l < 0 by linarith)]
  · omega

/-- At the switching price both extreme pages really are maximizers. The
full clique is unaffordable. Equality of the decoy price and this breakpoint
would also allow feasible nonempty maximizers. -/
theorem k1_clique_breakpoint_attained {k c : ℕ} (hc : 2*c ≤ k) :
    let l := (k : ℝ)/2
    (∀ Z : Page k, penalized (cliqueDecoyInstance k c) l Z ≤
      penalized (cliqueDecoyInstance k c) l ∅) ∧
    (∀ Z : Page k, penalized (cliqueDecoyInstance k c) l Z ≤
      penalized (cliqueDecoyInstance k c) l (univ.disjSum ∅)) ∧
    (2*c = k → ∀ Z : Page k, penalized (cliqueDecoyInstance k c) l Z ≤
      penalized (cliqueDecoyInstance k c) l ((∅ : Finset (Fin (k+1))).disjSum univ)) := by
  let l := (k : ℝ)/2
  have bound (Z : Page k) : penalized (cliqueDecoyInstance k c) l Z ≤ 0 := by
    rw [clique_penalty]
    have hl : (c : ℝ) ≤ l := by
      have : (2 : ℝ)*c ≤ k := by exact_mod_cast hc
      unfold l
      linarith
    have hmax := (k1_clique_parametric_strictly_convex (l := l) (k := k)
      (m := 0) (by omega)).mpr (Or.inl ⟨rfl,le_rfl⟩) Z.toLeft.card
        (by simpa using Z.toLeft.card_le_univ)
    have h0 : cliqueScore l 0 = 0 := by simp [cliqueScore]
    rw [h0] at hmax
    exact add_nonpos hmax (mul_nonpos_of_nonneg_of_nonpos (by positivity) (sub_nonpos.mpr hl))
  have he : (∅ : Page k) = (∅ : Finset (Fin (k+1))).disjSum ∅ := by ext j; cases j <;> simp
  refine ⟨fun Z => (bound Z).trans ?_, fun Z => (bound Z).trans ?_,
    fun h Z => (bound Z).trans ?_⟩
  · rw [he, clique_penalty, toLeft_disjSum, toRight_disjSum]
    simp [cliqueScore]
  · rw [clique_penalty, toLeft_disjSum, toRight_disjSum, card_univ, Fintype.card_fin]
    simp [cliqueScore]
    nlinarith
  · have heq : (2 : ℝ)*c = k := by exact_mod_cast h
    rw [clique_penalty, toLeft_disjSum, toRight_disjSum]
    have price : (k : ℝ)/2 = c := by linarith
    simp [cliqueScore, price]

/-- Every pair of admissible counts is realized by a physical page. -/
theorem realize_counts {k m d : ℕ} (hm : m ≤ k+1) (hd : d ≤ k) :
    ∃ Z : Page k, Z.toLeft.card = m ∧ Z.toRight.card = d := by
  obtain ⟨S, _, hs⟩ := exists_subset_card_eq
    (show m ≤ (univ : Finset (Fin (k+1))).card by simpa using hm)
  obtain ⟨T, _, ht⟩ := exists_subset_card_eq
    (show d ≤ (univ : Finset (Fin k)).card by simpa using hd)
  exact ⟨S.disjSum T, by simpa using hs, by simpa using ht⟩

theorem clique_optimum {k c : ℕ} (hc : 2*c < k) :
    optimum (cliqueDecoyInstance k c) k 0 = k.choose 2 := by
  apply le_antisymm
  · refine optimum_le _ fun Z hz => ?_
    rw [clique_value, cliqueReward]
    have hb := (clique_fits Z).mp hz
    have h (m d : ℕ) (hmd : m + d ≤ k) : m.choose 2 + d*c ≤ k.choose 2 := by
      suffices (m.choose 2 : ℝ) + (d : ℝ)*c ≤ k.choose 2 by exact_mod_cast this
      rw [Nat.cast_choose_two, Nat.cast_choose_two]
      have hc' : (2 : ℝ)*c + 1 ≤ k := by exact_mod_cast hc
      have hmd' : (m : ℝ) + d ≤ k := by exact_mod_cast hmd
      have hmc : (m : ℝ) ≤ k := by linarith
      nlinarith [mul_nonneg (sub_nonneg.mpr hmc)
        (show 0 ≤ (k : ℝ) + m - 1 - 2*c by linarith),
        mul_le_mul_of_nonneg_right hmd' (Nat.cast_nonneg (α := ℝ) c)]
    exact h _ _ hb
  · obtain ⟨Z, hm, hd⟩ := realize_counts (k := k) (Nat.le_succ k) (Nat.zero_le k)
    have hz : Fits (cliqueDecoyInstance k c) k 0 Z := (clique_fits Z).mpr (by omega)
    simpa [clique_value, cliqueReward, hm, hd] using le_optimum _ hz

/-- Unit costs make gain per byte equal to marginal reward. A tie goes to a
decoy. With at most k total positions neither class runs out before the last step. -/
def residualFill (c : ℕ) : ℕ → ℕ → ℕ → ℕ × ℕ
  | 0, m, d => (m,d)
  | n+1, m, d =>
    if m ≤ c then residualFill c n m (d+1) else residualFill c n (m+1) d

def greedyVal (k c seed : ℕ) :=
  let p := residualFill c (k-seed) seed 0
  cliqueReward c p.1 p.2

theorem greedy_marginal (c m d : ℕ) :
    cliqueReward c (m+1) d = cliqueReward c m d + m ∧
    cliqueReward c m (d+1) = cliqueReward c m d + c ∧
    (cliqueReward c (m+1) d ≤ cliqueReward c m (d+1) ↔ m ≤ c) := by
  have pair : (m+1).choose 2 = m + m.choose 2 := by
    simpa only [Nat.choose_one_right] using Nat.choose_succ_succ m 1
  simp only [cliqueReward, pair, Nat.add_mul, one_mul]
  omega

theorem residual_decoys {m c : ℕ} (h : m ≤ c) (n d : ℕ) :
    residualFill c n m d = (m,d+n) := by
  induction n generalizing d with
  | zero => rfl
  | succ n ih =>
    rw [residualFill, ite_eq_left h, ih]
    congr 1
    omega

theorem greedy_value {m c : ℕ} (h : m ≤ c) (k : ℕ) :
    greedyVal k c m = m.choose 2 + (k-m)*c := by
  simp [greedyVal, residual_decoys h, cliqueReward]

theorem c100b_29_atom_42_vs_91 :
    Fintype.card (Fin 15 ⊕ Fin 14) = 29 ∧
    (cliqueDecoyInstance 14 3).obligations.card = 119 ∧
    greedyVal 14 3 0 = 42 ∧ greedyVal 14 3 2 = 37 ∧
    optimum (cliqueDecoyInstance 14 3) 14 0 = 91 ∧
    (42 : ℝ)/91 = 6/13 ∧ (6 : ℝ)/13 < 1/2 := by
  refine ⟨by simp, ?_, by decide, by decide, ?_, by norm_num, by norm_num⟩
  · unfold cliqueDecoyInstance
    rw [card_disjSum, card_powersetCard, card_univ, card_univ,
      Fintype.card_fin, Fintype.card_fin]
    decide
  · rw [clique_optimum (by decide)]
    decide

theorem k1_residual_ratio {k c m : ℕ} (hk : 2*c < k) (hm : m ≤ c) :
    (greedyVal k c m : ℝ) / optimum (cliqueDecoyInstance k c) k 0 ≤ (2 : ℝ)*c/(k-1) := by
  have hm' : m.choose 2 ≤ m*c := by
    rw [Nat.choose_two_right]
    exact (Nat.div_le_self _ _).trans (Nat.mul_le_mul_left _ (by omega))
  have hv : greedyVal k c m ≤ k*c := by
    rw [greedy_value hm]
    exact (Nat.add_le_add_right hm' _).trans (by rw [← Nat.add_mul, Nat.add_sub_of_le (by omega)])
  rw [clique_optimum hk, Nat.cast_choose_two]
  apply (div_le_div_of_nonneg_right (show (greedyVal k c m : ℝ) ≤ (k : ℝ)*c by exact_mod_cast hv)
    (show 0 ≤ (k : ℝ)*(k-1)/2 by
      have : (1 : ℝ) ≤ k := by exact_mod_cast (show 1 ≤ k by omega)
      exact div_nonneg (mul_nonneg (by positivity) (sub_nonneg.mpr this)) (by norm_num))).trans
  by_cases h : k = 1
  · simp [h]
  have h1 : (1 : ℝ) < k := by exact_mod_cast (show 1 < k by omega)
  have hp : 0 < (k : ℝ)-1 := by linarith
  apply le_of_eq
  field_simp

/-- Uniform over all sufficiently large k and all seeds up to c, in particular
the empty page and any single pair for c = 3. -/
theorem k1_residual_greedy_asymptotic_zero (c : ℕ) {ε : ℝ} (hε : 0 < ε) :
    ∃ N : ℕ, ∀ k ≥ N, 2*c < k ∧ 0 < optimum (cliqueDecoyInstance k c) k 0 ∧
      ∀ m ≤ c, (greedyVal k c m : ℝ) / optimum (cliqueDecoyInstance k c) k 0 < ε := by
  obtain ⟨n, hn⟩ := exists_nat_gt ((2 : ℝ)*c/ε + 1)
  refine ⟨n + 2*c + 2, fun k hk => ?_⟩
  have hc : 2*c < k := by omega
  refine ⟨hc, by rw [clique_optimum hc]; exact Nat.choose_pos (by omega),
    fun m hm => (k1_residual_ratio hc hm).trans_lt ?_⟩
  have hn' : (n : ℝ) ≤ k := by exact_mod_cast (show n ≤ k by omega)
  have hk' : (1 : ℝ) < k := by exact_mod_cast (show 1 < k by omega)
  rw [div_lt_iff₀ (by linarith : 0 < (k : ℝ)-1), mul_comm ε]
  exact (div_lt_iff₀ hε).mp (show (2 : ℝ)*c/ε < (k : ℝ)-1 by linarith)

theorem zero_decoy_degeneracy :
    optimum (cliqueDecoyInstance 1 0) 1 0 = 0 ∧
    cliqueReward 0 1 0 = cliqueReward 0 0 1 ∧
    greedyVal 2 0 0 = 0 ∧ greedyVal 2 0 1 = 1 := by
  rw [clique_optimum (by decide)]
  decide

/-! ## K3. Independent components

The atom owner partitions physical bytes. The obligation owner keeps all OR
alternatives together. Since each mask contains all mandatory prerequisites,
the locality condition includes every prerequisite edge.
-/

def restrictComponent {J : Type} [DecidableEq J] (I : Selection U G O) (owner : O → J) (i : J) :=
  { I with obligations := I.obligations.filter fun o => owner o = i }

theorem k3_independent_component_additive {J : Type} [Fintype J] [DecidableEq J]
    [DecidableEq U] (I : Selection U G O) (a : U → J) (q : O → J)
    (locality : ∀ o ∈ I.obligations, ∀ g ∈ I.alternatives o, ∀ u ∈ I.atoms g, a u = q o)
    (Z : Finset U) :
    (∑ i, value (restrictComponent I q i) (Z.filter fun u => a u = i)) = value I Z ∧
    (∑ i, spend I.bytes (Z.filter fun u => a u = i)) = spend I.bytes Z ∧
    (∑ i, spend I.slots (Z.filter fun u => a u = i)) = spend I.slots Z := by
  refine ⟨?_, sum_fiberwise Z a I.bytes, sum_fiberwise Z a I.slots⟩
  unfold value
  rw [← sum_fiberwise I.obligations q]
  refine sum_congr rfl fun i _ => sum_congr rfl fun o ho => ?_
  obtain ⟨ho, hi⟩ := mem_filter.mp ho
  have eq : (∃ g ∈ I.alternatives o, I.atoms g ⊆ Z.filter (fun u => a u = i)) ↔
      ∃ g ∈ I.alternatives o, I.atoms g ⊆ Z := by
    constructor
    · rintro ⟨g, hg, h⟩
      exact ⟨g, hg, h.trans (filter_subset _ _)⟩
    · rintro ⟨g, hg, h⟩
      exact ⟨g, hg, fun u hu => mem_filter.mpr ⟨h hu, (locality o ho g hg u hu).trans hi⟩⟩
  simp only [restrictComponent, eq]

/-- The cheaper proof of the first obligation is private. Its more expensive
alternative also pays the entire cost of the other obligation. -/
def coupled (prune : Bool) : Selection (Fin 2) (Fin 2) (Fin 2) where
  bytes u := u.val + 1
  slots _ := 0
  atoms g := {g}
  obligations := univ
  alternatives o := if o = 0 ∧ prune = false then {0,1} else {o}
  reward _ := 1

theorem k3_coupled_local_pareto_pruning_fails :
    let localPage := { coupled false with obligations := {0} }
    spend localPage.bytes {0} < spend localPage.bytes {1} ∧
    value localPage {0} = value localPage {1} ∧
    optimum (coupled false) 2 0 = 2 ∧ optimum (coupled true) 2 0 = 1 := by
  decide

/-! ### Reward-inverted profiles

The second coordinate is a remaining slot allowance. Only reward is exact.
Consequently a lookup at K already takes the minimum over all slot counts ≤ K.
-/

structure Profile where
  bytes : ℕ
  slots : ℕ
  reward : ℕ
  deriving DecidableEq

abbrev Components := List (Finset Profile)
abbrev Row := ℕ → ℕ → WithTop ℕ

/-- Independent specification by one actual profile per component. -/
inductive Attains : Components → ℕ → ℕ → ℕ → Prop
  | nil : Attains [] 0 0 0
  | cons {P : Finset Profile} {Ps : Components} {p : Profile} {v s b : ℕ} :
      p ∈ P → Attains Ps v s b → Attains (P :: Ps) (p.reward+v) (p.slots+s) (p.bytes+b)

def entry (prev : Row) (v k : ℕ) (p : Profile) : WithTop ℕ :=
  if p.reward ≤ v ∧ p.slots ≤ k then
    (p.bytes : WithTop ℕ) + prev (v-p.reward) (k-p.slots)
  else ⊤

def rewardInvertedDP : Components → Row
  | [], v, _ => if v = 0 then 0 else ⊤
  | P :: Ps, v, k => P.inf (entry (rewardInvertedDP Ps) v k)

def rewardInvertedDP1D (Ps : Components) (v : ℕ) :=
  rewardInvertedDP (Ps.map fun P => P.image fun p => {p with slots := 0}) v 0

theorem entry_le (prev : Row) (v k B : ℕ) (p : Profile) :
    entry prev v k p ≤ B ↔ p.reward ≤ v ∧ p.slots ≤ k ∧ p.bytes ≤ B ∧
      prev (v-p.reward) (k-p.slots) ≤ (↑(B-p.bytes) : WithTop ℕ) := by
  unfold entry
  split
  · next h =>
      rcases h with ⟨hv, hk⟩
      cases prev (v-p.reward) (k-p.slots) with
      | top => simp
      | coe n =>
        constructor
        · intro h
          have ht : p.bytes + n ≤ B := WithTop.coe_le_coe.mp h
          exact ⟨hv, hk, by omega, WithTop.coe_le_coe.mpr (by omega : n ≤ B-p.bytes)⟩
        · rintro ⟨_,_,hb,hn⟩
          have ht : n ≤ B-p.bytes := WithTop.coe_le_coe.mp hn
          exact WithTop.coe_le_coe.mpr (by omega : p.bytes + n ≤ B)
  · next h =>
      exact iff_of_false (WithTop.coe_lt_top B).not_ge (fun e => h ⟨e.1,e.2.1⟩)

theorem k3_reward_inverted_dp_galois (Ps : Components) (v k B : ℕ) :
    rewardInvertedDP Ps v k ≤ B ↔
      ∃ s b, Attains Ps v s b ∧ s ≤ k ∧ b ≤ B := by
  induction Ps generalizing v k B with
  | nil =>
    constructor
    · intro h
      by_cases hv : v = 0
      · subst v
        exact ⟨0, 0, .nil, Nat.zero_le _, Nat.zero_le _⟩
      · simp [rewardInvertedDP, hv] at h
    · rintro ⟨s, b, h, _, _⟩
      cases h
      simp [rewardInvertedDP]
  | cons P Ps ih =>
    rw [rewardInvertedDP]
    refine (Finset.inf_le_iff (s := P) (f := entry (rewardInvertedDP Ps) v k)
      (WithTop.coe_lt_top B)).trans ?_
    constructor
    · rintro ⟨p, hp, he⟩
      obtain ⟨hv, hk, hb, ht⟩ := (entry_le _ _ _ _ _).mp he
      obtain ⟨s, b, ha, hs, hc⟩ := (ih _ _ _).mp ht
      refine ⟨p.slots+s, p.bytes+b, ?_, by omega, by omega⟩
      simpa only [Nat.add_sub_of_le hv] using Attains.cons hp ha
    · rintro ⟨s, b, ha, hs, hb⟩
      cases ha with
      | @cons _ _ p v' s' b' hp h =>
        refine ⟨p, hp, (entry_le _ _ _ _ _).mpr ⟨by omega, by omega, by omega, ?_⟩⟩
        rw [Nat.add_sub_cancel_left]
        exact (ih _ _ _).mpr ⟨s', b', h, by omega, by omega⟩

/-- No artificial finite sentinel: exactly the impossible cells have infinite cost. -/
theorem k3_reward_inverted_dp_exact (Ps : Components) (v k : ℕ) :
    (rewardInvertedDP Ps v k = ⊤ ↔ ¬ ∃ s b, Attains Ps v s b ∧ s ≤ k) ∧
    ∀ b : ℕ, rewardInvertedDP Ps v k = b ↔
      IsLeast {n : ℕ | ∃ s, Attains Ps v s n ∧ s ≤ k} b := by
  constructor
  · constructor
    · rintro h ⟨s, b, ha, hs⟩
      have le := (k3_reward_inverted_dp_galois Ps v k b).mpr ⟨s,b,ha,hs,le_rfl⟩
      rw [h] at le
      exact (WithTop.coe_lt_top b).not_ge le
    · intro h
      cases he : rewardInvertedDP Ps v k with
      | top => rfl
      | coe b =>
        obtain ⟨s,n,ha,hs,_⟩ := (k3_reward_inverted_dp_galois Ps v k b).mp he.le
        exact (h ⟨s,n,ha,hs⟩).elim
  · intro b
    constructor
    · intro eq
      have hmin (n : ℕ) (hn : ∃ s, Attains Ps v s n ∧ s ≤ k) : b ≤ n := by
        obtain ⟨s,ha,hs⟩ := hn
        have h := (k3_reward_inverted_dp_galois Ps v k n).mpr ⟨s,n,ha,hs,le_rfl⟩
        rw [eq] at h
        exact WithTop.coe_le_coe.mp h
      obtain ⟨s,n,ha,hs,hb⟩ := (k3_reward_inverted_dp_galois Ps v k b).mp eq.le
      have hn := le_antisymm hb (hmin n ⟨s,ha,hs⟩)
      subst n
      exact ⟨⟨s, ha, hs⟩, fun n hn => hmin n hn⟩
    · rintro ⟨⟨s, ha, hs⟩, hmin⟩
      have h := (k3_reward_inverted_dp_galois Ps v k b).mpr ⟨s,b,ha,hs,le_rfl⟩
      apply le_antisymm h
      cases he : rewardInvertedDP Ps v k with
      | top => exact le_top
      | coe n =>
        obtain ⟨s',n',ha',hs',hb'⟩ := (k3_reward_inverted_dp_galois Ps v k n).mp he.le
        exact WithTop.coe_le_coe.mpr ((hmin (show n' ∈ {n | ∃ j, Attains Ps v j n ∧ j ≤ k}
          from ⟨s',ha',hs'⟩)).trans hb')

theorem one_dimensional_spec (Ps : Components) (v B : ℕ) :
    rewardInvertedDP1D Ps v ≤ B ↔ ∃ s b, Attains Ps v s b ∧ b ≤ B := by
  let erase := fun P : Finset Profile => P.image fun p => {p with slots := 0}
  have spec (ps : Components) (w b : ℕ) :
      Attains (ps.map erase) w 0 b ↔ ∃ s, Attains ps w s b := by
    induction ps generalizing w b with
    | nil =>
      constructor
      · intro h
        cases h
        exact ⟨0,.nil⟩
      · rintro ⟨s,h⟩
        cases h
        exact .nil
    | cons P ps ih =>
      rw [List.map_cons]
      constructor
      · intro h
        generalize he : 0 = slots at h
        cases h with
        | @cons _ _ p' w' s' b' hp ht =>
          have : s' = 0 := by omega
          subst s'
          obtain ⟨p,hmem,rfl⟩ := mem_image.mp hp
          obtain ⟨s,ha⟩ := (ih _ _).mp ht
          exact ⟨p.slots+s, Attains.cons (p := p) hmem ha⟩
      · rintro ⟨s,h⟩
        cases h with
        | @cons _ _ p w' s' b' hp ht =>
          exact .cons (p := {p with slots := 0}) (mem_image.mpr ⟨p,hp,rfl⟩)
            ((ih _ _).mpr ⟨s',ht⟩)
  rw [rewardInvertedDP1D, k3_reward_inverted_dp_galois]
  constructor
  · rintro ⟨s,b,h,hs,hb⟩
    have : s = 0 := by omega
    subst s
    obtain ⟨j,hj⟩ := (spec Ps v b).mp h
    exact ⟨j,b,hj,hb⟩
  · rintro ⟨s,b,h,hb⟩
    exact ⟨0,b,(spec Ps v b).mpr ⟨s,h⟩,le_rfl,hb⟩

/-- Materialize the two bounded coordinates once per stage. The previous row
is the only input to the next, including when a profile has zero reward. -/
def rollingRows (V K : ℕ) : Components → Vector (Vector (WithTop ℕ) (K+1)) (V+1)
  | [] => Vector.ofFn fun v => Vector.ofFn fun _ => if v.val = 0 then 0 else ⊤
  | P :: Ps =>
    let prev := rollingRows V K Ps
    let read := fun v k => if h : v < V+1 ∧ k < K+1 then
        (prev.get ⟨v, h.1⟩).get ⟨k, h.2⟩ else ⊤
    Vector.ofFn fun v => Vector.ofFn fun k => P.inf (entry read v.val k.val)

theorem rollingRows_exact (V K : ℕ) (Ps : Components) (v : Fin (V+1)) (k : Fin (K+1)) :
    ((rollingRows V K Ps).get v).get k = rewardInvertedDP Ps v k := by
  induction Ps generalizing v k with
  | nil => simp [rollingRows, rewardInvertedDP]
  | cons P Ps ih =>
    rw [rollingRows, Vector.get_ofFn, Vector.get_ofFn, rewardInvertedDP]
    congr 1
    funext p
    have hv : v.val - p.reward < V+1 := by omega
    have hk : k.val - p.slots < K+1 := by omega
    simp only [entry, dite_eq_left (And.intro hv hk), ih]

def bestReward (Ps : Components) (V B K : ℕ) :=
  let rows := rollingRows V K Ps
  (univ.filter fun v : Fin (V+1) => (rows.get v).get ⟨K, by omega⟩ ≤ (B : WithTop ℕ)).sup Fin.val

theorem k3_best_reward (Ps : Components) (V B K : ℕ)
    (bound : ∀ v s b, Attains Ps v s b → s ≤ K → b ≤ B → v ≤ V)
    (nonempty : ∃ v s b, Attains Ps v s b ∧ s ≤ K ∧ b ≤ B) :
    IsGreatest {v | ∃ s b, Attains Ps v s b ∧ s ≤ K ∧ b ≤ B} (bestReward Ps V B K) := by
  let ok := fun v : Fin (V+1) =>
    ((rollingRows V K Ps).get v).get ⟨K, by omega⟩ ≤ (B : WithTop ℕ)
  have spec (v : Fin (V+1)) : ok v ↔ ∃ s b, Attains Ps v s b ∧ s ≤ K ∧ b ≤ B := by
    unfold ok
    rw [rollingRows_exact]
    exact k3_reward_inverted_dp_galois _ _ _ _
  let vs := univ.filter ok
  have mem (v s b : ℕ) (ha : Attains Ps v s b) (hs : s ≤ K) (hb : b ≤ B) :
      (⟨v, by have := bound _ _ _ ha hs hb; omega⟩ : Fin (V+1)) ∈ vs :=
    mem_filter.mpr ⟨mem_univ _, (spec _).mpr ⟨s,b,ha,hs,hb⟩⟩
  obtain ⟨v,s,b,ha,hs,hb⟩ := nonempty
  obtain ⟨i, hi, hmax⟩ := exists_max_image vs Fin.val ⟨_, mem v s b ha hs hb⟩
  have eq : bestReward Ps V B K = i.val :=
    le_antisymm (Finset.sup_le hmax) (le_sup (f := Fin.val) hi)
  constructor
  · rw [eq]
    exact (spec i).mp (mem_filter.mp hi).2
  · rintro w ⟨s',b',ha',hs',hb'⟩
    exact le_sup (f := Fin.val) (mem w s' b' ha' hs' hb')

/-! ### From local atom subsets to the global optimum -/

/-- Component names are their atom sets. Explicit obligation ownership also
places proofs with empty prerequisite masks in exactly one component. -/
structure ComponentSelection (U G O : Type) where
  base : Selection U G O
  atomOwner : U → Finset U
  obligationOwner : O → Finset U

section ComponentProfiles

variable [DecidableEq U] (I : ComponentSelection U G O)

/-- Each atom belongs to exactly its owner's block. All alternatives for
one obligation, including their prerequisites, stay in the same block. -/
structure IndependentComponents (C : List (Finset U)) : Prop where
  nodup : C.Nodup
  cover : ∀ u, I.atomOwner u ∈ C
  fibers : ∀ D ∈ C, ∀ u, u ∈ D ↔ I.atomOwner u = D
  owners : ∀ o ∈ I.base.obligations, I.obligationOwner o ∈ C
  locality : ∀ o ∈ I.base.obligations, ∀ g ∈ I.base.alternatives o,
    ∀ u ∈ I.base.atoms g, I.atomOwner u = I.obligationOwner o

def localProfile (D Z : Finset U) : Profile :=
  ⟨spend I.base.bytes Z, spend I.base.slots Z,
    value (restrictComponent I.base I.obligationOwner D) Z⟩

def componentProfiles (D : Finset U) : Finset Profile :=
  D.powerset.image (localProfile I D)

def profileSum (C : List (Finset U)) (z : Finset U → Finset U) (f : Profile → ℕ) :=
  ∑ D ∈ C.toFinset, f (localProfile I D (z D))

/-- A tuple of profiles can be lifted to one subset per block, even when
several different subsets have the same profile. -/
theorem component_profile_choices (C : List (Finset U)) (hn : C.Nodup) (v s b : ℕ) :
    Attains (C.map (componentProfiles I)) v s b ↔
      ∃ z : Finset U → Finset U, (∀ D ∈ C, z D ⊆ D) ∧
        v = profileSum I C z Profile.reward ∧ s = profileSum I C z Profile.slots ∧
        b = profileSum I C z Profile.bytes := by
  induction C generalizing v s b with
  | nil =>
    constructor
    · intro h
      cases h
      exact ⟨fun _ => ∅, by simp [profileSum]⟩
    · rintro ⟨z, _, hv, hs, hb⟩
      simp only [profileSum, List.toFinset_nil, sum_empty] at hv hs hb
      subst v s b
      exact .nil
  | cons D C ih =>
    obtain ⟨hd, hn⟩ := List.nodup_cons.mp hn
    have splitSum (z w : Finset U → Finset U) (ht : ∀ E ∈ C, z E = w E) (f : Profile → ℕ) :
        profileSum I (D :: C) z f = f (localProfile I D (z D)) + profileSum I C w f := by
      unfold profileSum
      rw [List.toFinset_cons, sum_insert (by simpa using hd : D ∉ C.toFinset)]
      congr 1
      exact sum_congr rfl fun E he => by rw [ht E (List.mem_toFinset.mp he)]
    rw [List.map_cons]
    constructor
    · intro h
      cases h with
      | @cons _ _ p v' s' b' hp ha =>
        obtain ⟨T, hT, rfl⟩ := mem_image.mp hp
        obtain ⟨w, hw, rfl, rfl, rfl⟩ := (ih hn _ _ _).mp ha
        let z := fun E => if E = D then T else w E
        have tailEq (E) (he : E ∈ C) : z E = w E := by
          have hne : E ≠ D := fun e => hd (e ▸ he)
          simp [z, hne]
        refine ⟨z, ?_, ?_⟩
        · intro E he
          rcases List.mem_cons.mp he with rfl | he
          · simpa [z] using mem_powerset.mp hT
          · rw [tailEq E he]
            exact hw E he
        · simp [splitSum z w tailEq, show z D = T by simp [z]]
    · rintro ⟨z, hz, rfl, rfl, rfl⟩
      simp only [splitSum z z (fun _ _ => rfl)]
      exact .cons (p := localProfile I D (z D))
        (mem_image.mpr ⟨z D, mem_powerset.mpr (hz D (by simp)), rfl⟩)
        ((ih hn _ _ _).mpr ⟨z, fun E he => hz E (List.mem_cons_of_mem _ he), rfl, rfl, rfl⟩)

variable [Fintype U]

/-- Reindex the owner sums by the listed blocks. Unlisted owner labels
carry neither atoms nor obligations. -/
theorem component_profile_totals (C : List (Finset U)) (h : IndependentComponents I C)
    (z : Finset U → Finset U) (Z : Finset U)
    (hz : ∀ D ∈ C, Z.filter (fun u => I.atomOwner u = D) = z D) :
    profileSum I C z Profile.reward = value I.base Z ∧
    profileSum I C z Profile.slots = spend I.base.slots Z ∧
    profileSum I C z Profile.bytes = spend I.base.bytes Z := by
  let part := fun D => Z.filter fun u => I.atomOwner u = D
  have eq (f : Profile → ℕ) (zero : f ⟨0,0,0⟩ = 0) :
      profileSum I C z f = ∑ D, f (localProfile I D (part D)) := by
    calc
      _ = ∑ D ∈ C.toFinset, f (localProfile I D (part D)) :=
        sum_congr rfl fun D hd => congrArg (fun T => f (localProfile I D T))
          (hz D (List.mem_toFinset.mp hd)).symm
      _ = _ := by
        apply sum_subset (subset_univ _)
        intro D _ hd
        have emptyAtoms : part D = ∅ := filter_eq_empty_iff.mpr fun u _ hu =>
          hd (List.mem_toFinset.mpr (hu ▸ h.cover u))
        have emptyObligations : (restrictComponent I.base I.obligationOwner D).obligations = ∅ :=
          filter_eq_empty_iff.mpr fun o ho he =>
            hd (List.mem_toFinset.mpr (he ▸ h.owners o ho))
        simpa only [localProfile, emptyAtoms, spend, value, emptyObligations, sum_empty] using zero
  obtain ⟨hv, hb, hs⟩ := k3_independent_component_additive I.base I.atomOwner
    I.obligationOwner h.locality Z
  exact ⟨(eq Profile.reward rfl).trans hv, (eq Profile.slots rfl).trans hs,
    (eq Profile.bytes rfl).trans hb⟩

/-- Restriction and union preserve all three coordinates exactly. No
capacity test or dominance pruning takes place in this correspondence. -/
theorem k3_selection_iff_component_profiles (C : List (Finset U)) (h : IndependentComponents I C)
    (v s b : ℕ) :
    (∃ Z, value I.base Z = v ∧ spend I.base.slots Z = s ∧ spend I.base.bytes Z = b) ↔
      Attains (C.map (componentProfiles I)) v s b := by
  rw [component_profile_choices I C h.nodup]
  constructor
  · rintro ⟨Z, rfl, rfl, rfl⟩
    let z := fun D => Z.filter fun u => I.atomOwner u = D
    obtain ⟨hv, hs, hb⟩ := component_profile_totals I C h z Z (fun _ _ => rfl)
    exact ⟨z, fun D hd u hu => (h.fibers D hd u).mpr (mem_filter.mp hu).2,
      hv.symm, hs.symm, hb.symm⟩
  · rintro ⟨z, hz, rfl, rfl, rfl⟩
    let Z := C.toFinset.biUnion z
    have part (D) (hd : D ∈ C) : Z.filter (fun u => I.atomOwner u = D) = z D := by
      ext u
      constructor
      · intro hu
        obtain ⟨hu, huD⟩ := mem_filter.mp hu
        obtain ⟨E, he, hue⟩ := mem_biUnion.mp hu
        have he' := List.mem_toFinset.mp he
        have eq := (h.fibers E he' u).mp (hz E he' hue)
        rw [← huD, eq]
        exact hue
      · intro hu
        exact mem_filter.mpr ⟨mem_biUnion.mpr ⟨D, List.mem_toFinset.mpr hd, hu⟩,
          (h.fibers D hd u).mp (hz D hd hu)⟩
    obtain ⟨hv, hs, hb⟩ := component_profile_totals I C h z Z part
    exact ⟨Z, hv.symm, hs.symm, hb.symm⟩

/-- The sum of all obligation rewards supplies a computable row bound
without consulting the optimum or assuming an attainable reward. -/
theorem k3_independent_selection_dp_exact (C : List (Finset U)) (h : IndependentComponents I C)
    (B K : ℕ) :
    bestReward (C.map (componentProfiles I)) (∑ o ∈ I.base.obligations, I.base.reward o) B K =
      optimum I.base B K := by
  have corr := k3_selection_iff_component_profiles I C h
  have bound (v s b) (ha : Attains (C.map (componentProfiles I)) v s b) :
      v ≤ ∑ o ∈ I.base.obligations, I.base.reward o := by
    obtain ⟨Z, rfl, _, _⟩ := (corr _ _ _).mpr ha
    unfold value
    exact sum_le_sum fun _ _ => by split <;> simp
  have blank := (corr (value I.base ∅) 0 0).mp ⟨∅, rfl, by simp [spend]⟩
  have spec := k3_best_reward (C.map (componentProfiles I)) _ B K
    (fun v s b ha _ _ => bound v s b ha) ⟨_, _, _, blank, Nat.zero_le _, Nat.zero_le _⟩
  apply le_antisymm
  · obtain ⟨s, b, ha, hs, hb⟩ := spec.1
    obtain ⟨Z, hv, rfl, rfl⟩ := (corr _ _ _).mpr ha
    rw [← hv]
    exact le_optimum _ ⟨hb, hs⟩
  · refine optimum_le _ fun Z hz => spec.2 ⟨_, _, ?_, hz.2, hz.1⟩
    exact (corr _ _ _).mp ⟨Z, rfl, rfl, rfl⟩

end ComponentProfiles

/-! ### Eliminating the byte capacity -/

/-- For nonnegative byte sizes, the bound on all sets of size at most K
is the top-min(K, |U|) sum condition. Positive slots imply that size bound. -/
theorem k3_byte_cap_redundant_of_pos_slots (I : Selection U G O) (B K : ℕ)
    (pos : ∀ u, 1 ≤ I.slots u)
    (topK : ∀ T : Finset U, T.card ≤ K → spend I.bytes T ≤ B) (Z : Finset U) :
    Fits I B K Z ↔ spend I.slots Z ≤ K := by
  have card : Z.card ≤ spend I.slots Z := by
    simpa [spend] using sum_le_sum (s := Z) (fun u _ => pos u)
  exact ⟨And.right, fun hs => ⟨topK Z (card.trans hs), hs⟩⟩

section SlotOnly

variable [DecidableEq U] (I : ComponentSelection U G O)

/-- The reduced solver computes only (slots, reward), including for the
empty local subset. It never evaluates an atom's byte size. -/
def slotOptions (D : Finset U) : Finset (ℕ × ℕ) :=
  D.powerset.image fun Z =>
    (spend I.base.slots Z, value (restrictComponent I.base I.obligationOwner D) Z)

/-- One rolling row indexed solely by remaining slots. -/
def slotOnlyDP (K : ℕ) : List (Finset U) → Vector ℕ (K+1)
  | [] => Vector.ofFn fun _ => 0
  | D :: C =>
    let prev := slotOnlyDP K C
    let options := slotOptions I D
    Vector.ofFn fun k =>
      (options.filter fun p => p.1 ≤ k.val).sup fun p =>
        p.2 + prev.get ⟨k.val - p.1, by omega⟩

theorem slot_only_dp_spec (K : ℕ) (C : List (Finset U)) (k : Fin (K+1)) :
    IsGreatest {v | ∃ s b, Attains (C.map (componentProfiles I)) v s b ∧ s ≤ k.val}
      ((slotOnlyDP I K C).get k) := by
  induction C generalizing k with
  | nil =>
    simp only [List.map_nil, slotOnlyDP, Vector.get_ofFn]
    refine ⟨⟨0, 0, .nil, Nat.zero_le _⟩, ?_⟩
    rintro v ⟨s, b, ha, _⟩
    cases ha
    exact le_rfl
  | cons D C ih =>
    let options := (slotOptions I D).filter fun p => p.1 ≤ k.val
    let remaining := fun n : ℕ => (⟨k.val - n, by omega⟩ : Fin (K+1))
    let score := fun p : ℕ × ℕ => p.2 + (slotOnlyDP I K C).get (remaining p.1)
    have ne : options.Nonempty := by
      refine ⟨_, mem_filter.mpr ⟨mem_image.mpr ⟨∅, mem_powerset.mpr (empty_subset D), rfl⟩, ?_⟩⟩
      simp [spend]
    rw [List.map_cons, slotOnlyDP, Vector.get_ofFn]
    change IsGreatest _ (options.sup score)
    constructor
    · obtain ⟨p, hp, hmax⟩ := exists_max_image options score ne
      rw [show options.sup score = score p from
        le_antisymm (Finset.sup_le hmax) (le_sup (f := score) hp)]
      obtain ⟨hp, hk⟩ := mem_filter.mp hp
      obtain ⟨T, ht, rfl⟩ := mem_image.mp hp
      obtain ⟨s, b, ha, hs⟩ := (ih (remaining (spend I.base.slots T))).1
      refine ⟨_, _, Attains.cons (p := localProfile I D T) (mem_image.mpr ⟨T, ht, rfl⟩) ha, ?_⟩
      change spend I.base.slots T + s ≤ k.val
      change spend I.base.slots T ≤ k.val at hk
      change s ≤ k.val - spend I.base.slots T at hs
      omega
    · rintro v ⟨s, b, ha, hs⟩
      cases ha with
      | @cons _ _ p v' s' b' hp ht =>
        obtain ⟨T, hT, rfl⟩ := mem_image.mp hp
        let p := localProfile I D T
        have mem : (p.slots, p.reward) ∈ options :=
          mem_filter.mpr ⟨mem_image.mpr ⟨T, hT, rfl⟩, (Nat.le_add_right _ _).trans hs⟩
        apply le_trans _ (le_sup (f := score) mem)
        apply Nat.add_le_add_left
        exact (ih (remaining p.slots)).2 ⟨s', b', ht, by
          change s' ≤ k.val - p.slots
          change p.slots + s' ≤ k.val at hs
          omega⟩

theorem k3_byte_elimination_slot_only_exact [Fintype U] (C : List (Finset U))
    (h : IndependentComponents I C) (B K : ℕ) (pos : ∀ u, 1 ≤ I.base.slots u)
    (topK : ∀ T : Finset U, T.card ≤ K → spend I.base.bytes T ≤ B) :
    (slotOnlyDP I K C).get ⟨K, by omega⟩ = optimum I.base B K := by
  have spec := slot_only_dp_spec I K C ⟨K, by omega⟩
  have corr := k3_selection_iff_component_profiles I C h
  have fits := k3_byte_cap_redundant_of_pos_slots I.base B K pos topK
  apply le_antisymm
  · obtain ⟨s, b, ha, hs⟩ := spec.1
    obtain ⟨Z, hv, rfl, _⟩ := (corr _ _ _).mpr ha
    rw [← hv]
    exact le_optimum I.base ((fits Z).mpr hs)
  · refine optimum_le _ fun Z hz => spec.2 ⟨_, spend I.base.bytes Z, ?_, (fits Z).mp hz⟩
    exact (corr _ _ _).mp ⟨Z, rfl, rfl, rfl⟩

end SlotOnly

/-- Both singleton pages fit the top-one byte bound. The zero-slot atom
lets the pair share one slot, doubling the byte spend and the reward. -/
theorem k3_byte_elimination_zero_slot_counterexample :
    let I : Selection (Fin 2) (Fin 2) (Fin 2) :=
      { bytes := fun _ => 1, slots := Fin.val, atoms := fun g => {g},
        obligations := univ, alternatives := fun o => {o}, reward := fun _ => 1 }
    let Z : Finset (Fin 2) := univ
    I.slots 0 = 0 ∧ (∀ T : Finset (Fin 2), T.card ≤ 1 → spend I.bytes T ≤ 1) ∧
      1 < Z.card ∧ spend I.slots Z ≤ 1 ∧ 1 < spend I.bytes Z ∧ ¬ Fits I 1 1 Z ∧
      optimum I 1 1 = 1 ∧ value I Z = 2 := by
  decide

def cliqueProfiles (k : ℕ) : Finset Profile :=
  (range (k+2)).image fun i => ⟨i,0,i.choose 2⟩

def decoyProfiles (c : ℕ) : Finset Profile := {⟨0,0,0⟩,⟨1,0,c⟩}

def cliqueComponents (k c : ℕ) : Components :=
  cliqueProfiles k :: List.replicate k (decoyProfiles c)

theorem decoy_counts {n c v s b : ℕ} :
    Attains (List.replicate n (decoyProfiles c)) v s b ↔ s = 0 ∧ b ≤ n ∧ v = b*c := by
  induction n generalizing v s b with
  | zero =>
    simp only [List.replicate_zero]
    constructor
    · intro h
      cases h
      simp
    · rintro ⟨rfl,h,rfl⟩
      have : b = 0 := by omega
      subst b
      simpa using (Attains.nil : Attains [] 0 0 0)
  | succ n ih =>
    rw [List.replicate_succ]
    constructor
    · intro ha
      cases ha with
      | cons hp h =>
        obtain ⟨rfl, hb, rfl⟩ := ih.mp h
        simp only [decoyProfiles, mem_insert, mem_singleton] at hp
        rcases hp with rfl | rfl <;> simp [add_mul] <;> omega
    · rintro ⟨rfl,hb,rfl⟩
      cases b with
      | zero =>
        simpa using Attains.cons (p := ⟨0,0,0⟩) (P := decoyProfiles c) (by simp [decoyProfiles])
          (ih.mpr ⟨rfl, Nat.zero_le n, rfl⟩ : Attains (List.replicate n (decoyProfiles c)) (0*c) 0 0)
      | succ b =>
        have hx := Attains.cons (p := ⟨1,0,c⟩) (P := decoyProfiles c) (by simp [decoyProfiles])
          (ih.mpr ⟨rfl, by omega, rfl⟩ : Attains (List.replicate n (decoyProfiles c)) (b*c) 0 b)
        simpa [Nat.succ_mul, add_comm] using hx

theorem clique_profile_spec {k c v s b : ℕ} :
    Attains (cliqueComponents k c) v s b ↔
      ∃ m d, m ≤ k+1 ∧ d ≤ k ∧ s = 0 ∧ b = m+d ∧ v = cliqueReward c m d := by
  unfold cliqueComponents
  constructor
  · intro h
    cases h with
    | @cons _ _ p v' s' b' hp ha =>
      obtain ⟨rfl, hd, rfl⟩ := decoy_counts.mp ha
      obtain ⟨m, hm, rfl⟩ := mem_image.mp hp
      exact ⟨m,b',Nat.le_of_lt_succ (mem_range.mp hm),hd,rfl,rfl,rfl⟩
  · rintro ⟨m,d,hm,hd,rfl,rfl,rfl⟩
    exact Attains.cons (p := ⟨m,0,m.choose 2⟩) (mem_image.mpr ⟨m, mem_range.mpr (by omega), rfl⟩)
      (decoy_counts.mpr ⟨rfl,hd,rfl⟩ : Attains (List.replicate k (decoyProfiles c)) (d*c) 0 d)

/-- The rolling DP and the atom-level integer program have the very same
feasible rewards. No search over 2^(2k+1) pages is required. -/
theorem clique_dp_optimum (k c : ℕ) (hc : 2*c < k) (V : ℕ) (hv : k.choose 2 ≤ V) :
    bestReward (cliqueComponents k c) V k 0 = k.choose 2 := by
  have upper (v s b : ℕ) (ha : Attains (cliqueComponents k c) v s b) (hb : b ≤ k) :
      v ≤ k.choose 2 := by
    obtain ⟨m,d,hm,hd,rfl,rfl,rfl⟩ := clique_profile_spec.mp ha
    obtain ⟨Z,hz,hw⟩ := realize_counts hm hd
    have hf : Fits (cliqueDecoyInstance k c) k 0 Z := (clique_fits Z).mpr (by omega)
    simpa only [clique_value, hz, hw, clique_optimum hc] using le_optimum _ hf
  have witness : Attains (cliqueComponents k c) (k.choose 2) 0 k :=
    clique_profile_spec.mpr ⟨k,0,by omega,by omega,rfl,rfl,by simp [cliqueReward]⟩
  have spec := k3_best_reward (cliqueComponents k c) V k 0
    (fun v s b ha _ hb => (upper v s b ha hb).trans hv)
    ⟨_,_,_,witness,le_rfl,le_rfl⟩
  refine le_antisymm ?_ (spec.2 ⟨0,k,witness,le_rfl,le_rfl⟩)
  obtain ⟨s,b,ha,_,hb⟩ := spec.1
  exact upper _ s b ha hb

/-- Group the identical decoys by count for reduction in the kernel. Every
such count occurs, with exactly the same cost and reward as in the expanded DP. -/
def groupedComponents (k c : ℕ) : Components :=
  [cliqueProfiles k, (range (k+1)).image fun d => ⟨d, 0, d*c⟩]

theorem grouped_exact (k c v s b : ℕ) :
    Attains (groupedComponents k c) v s b ↔ Attains (cliqueComponents k c) v s b := by
  rw [clique_profile_spec]
  unfold groupedComponents
  constructor
  · intro h
    cases h with
    | cons hp h =>
      obtain ⟨m, hm, rfl⟩ := mem_image.mp hp
      cases h with
      | cons hq h =>
        obtain ⟨d, hd, rfl⟩ := mem_image.mp hq
        cases h
        exact ⟨m,d,Nat.le_of_lt_succ (mem_range.mp hm),Nat.le_of_lt_succ (mem_range.mp hd),
          rfl,rfl,rfl⟩
  · rintro ⟨m,d,hm,hd,rfl,rfl,rfl⟩
    exact Attains.cons (p := ⟨m,0,m.choose 2⟩) (mem_image.mpr ⟨m,mem_range.mpr (by omega),rfl⟩)
      (Attains.cons (p := ⟨d,0,d*c⟩) (mem_image.mpr ⟨d,mem_range.mpr (by omega),rfl⟩) .nil)

theorem grouped_dp_eq (k c v s : ℕ) :
    rewardInvertedDP (cliqueComponents k c) v s = rewardInvertedDP (groupedComponents k c) v s := by
  have eq (b : ℕ) : (rewardInvertedDP (cliqueComponents k c) v s ≤ b) ↔
      (rewardInvertedDP (groupedComponents k c) v s ≤ b) := by
    simp only [k3_reward_inverted_dp_galois, grouped_exact]
  apply le_antisymm
  · cases h : rewardInvertedDP (groupedComponents k c) v s with
    | top => exact le_top
    | coe n => exact (eq n).mpr h.le
  · cases h : rewardInvertedDP (cliqueComponents k c) v s with
    | top => exact le_top
    | coe n => exact (eq n).mp h.le

set_option maxRecDepth 8192 in
set_option maxHeartbeats 600000 in
theorem k3_c100_dp_recovers_exact_91 :
    rewardInvertedDP (cliqueComponents 14 3) 91 0 = (14 : WithTop ℕ) ∧
    bestReward (cliqueComponents 14 3) 147 14 0 = 91 := by
  constructor
  · rw [grouped_dp_eq]
    decide
  · rw [clique_dp_optimum 14 3 (by decide) 147 (by decide)]
    decide

theorem slot_limit_rejection :
    let Ps : Components := [{⟨2,1,3⟩,⟨4,0,3⟩}]
    rewardInvertedDP Ps 3 0 = (4 : WithTop ℕ) ∧
    rewardInvertedDP Ps 3 1 = (2 : WithTop ℕ) ∧
    rewardInvertedDP1D Ps 3 = (2 : WithTop ℕ) ∧
    rewardInvertedDP Ps 2 1 = ⊤ := by
  decide

/-! ### Multiple-choice relaxation and rounding

Each row can retain a different finite set of profile labels. Capacity slack
columns are included in the basis test, even when there are no components.
-/

structure MCKP (m d : ℕ) (P : Type) where
  choices : Fin m → Finset P
  profit : Fin m → P → ℝ
  charge : Fin m → P → Fin d → ℝ
  budget : Fin d → ℝ
  blank : Fin m → P
  available : ∀ i, blank i ∈ choices i
  zeroProfit : ∀ i, profit i (blank i) = 0
  zeroCharge : ∀ i r, charge i (blank i) r = 0
  nonneg : ∀ i, ∀ p ∈ choices i, 0 ≤ profit i p
  costs : ∀ i, ∀ p ∈ choices i, ∀ r, 0 ≤ charge i p r ∧ charge i p r ≤ budget r
  capacities : ∀ r, 0 ≤ budget r

section Relaxation

variable {m d : ℕ} {P : Type} (L : MCKP m d P)
local notation "Point" => Fin m → P → ℝ
local notation "Plan" => Fin m → P

noncomputable def mean (x : Point) (i : Fin m) (f : P → ℝ) :=
  ∑ p ∈ L.choices i, x i p * f p

noncomputable def lpProfit (x : Point) := ∑ i, mean L x i (L.profit i)
noncomputable def usage (x : Point) (r : Fin d) :=
  ∑ i, mean L x i (fun p => L.charge i p r)

structure Feasible (x : Point) : Prop where
  positive : ∀ i, ∀ p ∈ L.choices i, 0 ≤ x i p
  unit : ∀ i, ∑ p ∈ L.choices i, x i p = 1
  fits : ∀ r, usage L x r ≤ L.budget r

noncomputable def support (x : Point) (i : Fin m) :=
  (L.choices i).filter fun p => 0 < x i p

noncomputable def fractional (x : Point) :=
  univ.filter fun i => 1 < (support L x i).card

noncomputable def activeProfiles (x : Point) := univ.sigma (support L x)
noncomputable def positiveSlacks (x : Point) := univ.filter fun r => usage L x r < L.budget r

/-- The standard-form equality matrix restricted to positive variables.
A profile occupies its component row and all its resource rows. A positive
slack occupies only its own resource row. -/
noncomputable def basicColumn (x : Point) :
    (↥(activeProfiles L x) ⊕ ↥(positiveSlacks L x)) → (Fin m ⊕ Fin d) → ℝ
  | .inl p, .inl i => if p.val.1 = i then 1 else 0
  | .inl p, .inr r => L.charge p.val.1 p.val.2 r
  | .inr _, .inl _ => 0
  | .inr s, .inr r => if s.val = r then 1 else 0

structure Basic (x : Point) : Prop extends Feasible L x where
  independent : LinearIndependent ℝ (basicColumn L x)

theorem k3_mckp_bfs_support_bound {x : Point} (h : Basic L x) :
    (∑ i, (support L x i).card) + (positiveSlacks L x).card ≤ m+d := by
  have size {A B : Type} [Fintype A] [Fintype B]
      {cols : A ⊕ B → (Fin m ⊕ Fin d) → ℝ} (hc : LinearIndependent ℝ cols) :
      Fintype.card A + Fintype.card B ≤ m+d := by
    simpa only [Module.finrank_pi, Fintype.card_sum, Fintype.card_fin] using
      hc.fintype_card_le_finrank
  have finiteSize {A B : Type} (s : Finset A) (t : Finset B)
      {cols : (↥s ⊕ ↥t) → (Fin m ⊕ Fin d) → ℝ} (hc : LinearIndependent ℝ cols) :
      s.card + t.card ≤ m+d := by
    simpa only [Fintype.card_coe] using size hc
  simpa only [activeProfiles, card_sigma] using
    finiteSize (activeProfiles L x) (positiveSlacks L x) h.independent

theorem support_nonempty {x : Point} (h : Feasible L x) (i : Fin m) :
    (support L x i).Nonempty := by
  by_contra hn
  have hz : ∑ p ∈ L.choices i, x i p = 0 := by
    refine sum_eq_zero fun p hp => le_antisymm (le_of_not_gt ?_) (h.positive _ _ hp)
    exact fun hi => hn ⟨p, mem_filter.mpr ⟨hp,hi⟩⟩
  linarith [h.unit i]

theorem k3_mckp_at_most_d_fractional_components {x : Point} (h : Basic L x) :
    (fractional L x).card ≤ d := by
  have hsum : (∑ i : Fin m, (1 + if 1 < (support L x i).card then 1 else 0 : ℕ)) ≤
      ∑ i, (support L x i).card := by
    refine sum_le_sum fun i _ => ?_
    have := card_pos.mpr (support_nonempty L h.toFeasible i)
    split <;> omega
  rw [sum_add_distrib, sum_boole, Nat.cast_id, sum_const, card_univ, Fintype.card_fin,
    smul_eq_mul, mul_one] at hsum
  have bound := k3_mckp_bfs_support_bound L h
  unfold fractional
  omega

def IntegralFits (a : Plan) :=
  (∀ i, a i ∈ L.choices i) ∧ ∀ r, ∑ i, L.charge i (a i) r ≤ L.budget r

noncomputable def gain (a : Plan) := ∑ i, L.profit i (a i)

noncomputable def integralPart {x : Point} (h : Feasible L x) (i : Fin m) : P :=
  if i ∈ fractional L x then L.blank i else (support_nonempty L h i).choose

theorem integralPart_mem {x : Point} (h : Feasible L x) (i : Fin m) :
    integralPart L h i ∈ L.choices i := by
  unfold integralPart
  split
  · exact L.available i
  · exact (mem_filter.mp (support_nonempty L h i).choose_spec).1

/-- On an integral row all the LP mass is on the unique positive profile. -/
theorem integralPart_mean {x : Point} (h : Feasible L x) {i : Fin m}
    (hi : i ∉ fractional L x) (f : P → ℝ) :
    mean L x i f = f (integralPart L h i) := by
  have hc : (support L x i).card ≤ 1 := le_of_not_gt (fun hgt =>
    hi (mem_filter.mpr ⟨mem_univ i,hgt⟩))
  have hp : integralPart L h i ∈ support L x i := by
    rw [integralPart, ite_eq_right hi]
    exact (support_nonempty L h i).choose_spec
  calc
    _ = ∑ p ∈ L.choices i, x i p * f (integralPart L h i) := by
      refine sum_congr rfl fun p hmem => ?_
      rcases (h.positive _ _ hmem).eq_or_lt with h0 | hpos
      · rw [← h0, zero_mul, zero_mul]
      · have eq := card_le_one.mp hc p (mem_filter.mpr ⟨hmem,hpos⟩) _ hp
        rw [eq]
    _ = _ := by rw [← sum_mul, h.unit, one_mul]

theorem integralPart_fits {x : Point} (h : Feasible L x) : IntegralFits L (integralPart L h) := by
  refine ⟨integralPart_mem L h, fun r => le_trans ?_ (h.fits r)⟩
  refine sum_le_sum fun i _ => ?_
  by_cases hi : i ∈ fractional L x
  · rw [integralPart, ite_eq_left hi, L.zeroCharge]
    exact sum_nonneg fun p hp => mul_nonneg (h.positive _ _ hp) (L.costs _ _ hp r).1
  · rw [integralPart_mean L h hi]

theorem best_profile_exists (i : Fin m) :
    ∃ p ∈ L.choices i, ∀ q ∈ L.choices i, L.profit i q ≤ L.profit i p :=
  exists_max_image _ _ ⟨_, L.available i⟩

noncomputable def bestProfile (i : Fin m) := (best_profile_exists L i).choose

noncomputable def solo (i j : Fin m) := if j = i then bestProfile L i else L.blank j

theorem solo_fits (i : Fin m) : IntegralFits L (solo L i) := by
  have hp : bestProfile L i ∈ L.choices i := (best_profile_exists L i).choose_spec.1
  constructor
  · intro j
    by_cases h : j = i
    · subst j
      simpa [solo] using hp
    · simpa [solo, h] using L.available j
  · intro r
    rw [sum_eq_single i]
    · simpa [solo] using (L.costs i _ hp r).2
    · intro j _ h
      simp [solo, h, L.zeroCharge]
    · simp

theorem solo_gain (i : Fin m) : gain L (solo L i) = L.profit i (bestProfile L i) := by
  rw [gain, sum_eq_single i]
  · simp [solo]
  · intro j _ h
    simp [solo, h, L.zeroProfit]
  · simp

theorem solo_dominates {x : Point} (h : Feasible L x) (i : Fin m) :
    mean L x i (L.profit i) ≤ gain L (solo L i) := by
  rw [solo_gain]
  calc
    _ ≤ ∑ p ∈ L.choices i, x i p * L.profit i (bestProfile L i) :=
      sum_le_sum fun p hp => mul_le_mul_of_nonneg_left
        ((best_profile_exists L i).choose_spec.2 _ hp) (h.positive _ _ hp)
    _ = _ := by rw [← sum_mul, h.unit, one_mul]

/-- An explicit finite family, with one index for the integral part and one
for each fractional component. Distinct indices may give the same plan. -/
noncomputable def candidate {x : Point} (h : Feasible L x) : Option ↥(fractional L x) → Plan
  | none => integralPart L h
  | some i => solo L i.val

theorem candidate_fits {x : Point} (h : Feasible L x) (j : Option ↥(fractional L x)) :
    IntegralFits L (candidate L h j) := by
  cases j with
  | none => exact integralPart_fits L h
  | some i => exact solo_fits L i.val

noncomputable def rounded {x : Point} (h : Feasible L x) :=
  univ.sup' univ_nonempty fun j => gain L (candidate L h j)

theorem rounded_attained {x : Point} (h : Feasible L x) :
    ∃ a, IntegralFits L a ∧ rounded L h = gain L a := by
  obtain ⟨j, _, hj⟩ := exists_mem_eq_sup' univ_nonempty (fun j => gain L (candidate L h j))
  exact ⟨_, candidate_fits L h j, hj⟩

theorem rounding_bound {x : Point} (h : Basic L x) :
    lpProfit L x / ((d : ℝ)+1) ≤ rounded L h.toFeasible := by
  let b := rounded L h.toFeasible
  have ha : gain L (integralPart L h.toFeasible) ≤ b :=
    le_sup' (fun j => gain L (candidate L h.toFeasible j)) (mem_univ none)
  have hb : 0 ≤ b := le_trans (sum_nonneg fun i _ =>
    L.nonneg i _ (integralPart_mem L h.toFeasible i)) ha
  have hx (i : Fin m) : mean L x i (L.profit i) ≤
      L.profit i (integralPart L h.toFeasible i) + (if i ∈ fractional L x then b else 0) := by
    by_cases hi : i ∈ fractional L x
    · rw [ite_eq_left hi, integralPart, ite_eq_left hi, L.zeroProfit, zero_add]
      let j : Option ↥(fractional L x) := some ⟨i,hi⟩
      have hj : gain L (candidate L h.toFeasible j) ≤ b :=
        le_sup' (fun t => gain L (candidate L h.toFeasible t)) (mem_univ j)
      exact (solo_dominates L h.toFeasible i).trans hj
    · rw [integralPart_mean L h.toFeasible hi, ite_eq_right hi, add_zero]
  have hs := sum_le_sum (s := univ) (fun i _ => hx i)
  rw [sum_add_distrib, sum_ite_mem univ (fractional L x) (fun _ => b),
    univ_inter, sum_const, nsmul_eq_mul] at hs
  have hd : ((fractional L x).card : ℝ) ≤ d := by
    exact_mod_cast k3_mckp_at_most_d_fractional_components L h
  rw [div_le_iff₀ (by positivity : 0 < (d : ℝ)+1)]
  change lpProfit L x ≤ b * (d+1)
  change lpProfit L x ≤ gain L (integralPart L h.toFeasible) + _ at hs
  nlinarith [mul_le_mul_of_nonneg_right hd hb]

/-- Optimality is needed only for comparison with the integer optimum.
The support and LP rounding inequalities above hold at every basic point. -/
def LPOptimal (x : Point) := ∀ y, Feasible L y → lpProfit L y ≤ lpProfit L x

theorem lp_relaxation {x : Point} (opt : LPOptimal L x) {a : Plan} (ha : IntegralFits L a) :
    gain L a ≤ lpProfit L x := by
  classical
  let y : Point := fun i p => if p = a i then 1 else 0
  have eq (i : Fin m) (f : P → ℝ) : mean L y i f = f (a i) := by
    simp [mean, y, ite_mul, ha.1 i]
  have hy : Feasible L y := by
    refine ⟨fun i p _ => ?_, fun i => ?_, fun r => ?_⟩
    · unfold y
      split <;> norm_num
    · simp [y, ha.1 i]
    · simpa only [usage, eq] using ha.2 r
  have h := opt y hy
  simpa only [lpProfit, eq, gain] using h

theorem k3_mckp_general_d_approx {x : Point} (h : Basic L x) (opt : LPOptimal L x) :
    Fintype.card (Option ↥(fractional L x)) ≤ d+1 ∧
    (∀ j, IntegralFits L (candidate L h.toFeasible j)) ∧
    lpProfit L x / ((d : ℝ)+1) ≤ rounded L h.toFeasible ∧
    ∀ a, IntegralFits L a → gain L a / ((d : ℝ)+1) ≤ lpProfit L x / ((d : ℝ)+1) := by
  refine ⟨?_, candidate_fits L h.toFeasible, rounding_bound L h, fun a ha =>
    div_le_div_of_nonneg_right (lp_relaxation L opt ha) (by positivity)⟩
  rw [Fintype.card_option, Fintype.card_coe]
  exact Nat.add_le_add_right (k3_mckp_at_most_d_fractional_components L h) _

/-- For one resource, the maximum over the candidate family is literally
max(A,D) when a row is fractional. Otherwise only the integral part remains. -/
theorem rounded_single_capacity (M : MCKP m 1 P) {x : Point} (h : Basic M x) :
    ((fractional M x) = ∅ →
      rounded M h.toFeasible = gain M (integralPart M h.toFeasible)) ∧
    ∀ i ∈ fractional M x, rounded M h.toFeasible =
      max (gain M (integralPart M h.toFeasible)) (gain M (solo M i)) := by
  have a : gain M (integralPart M h.toFeasible) ≤ rounded M h.toFeasible :=
    le_sup' (fun j => gain M (candidate M h.toFeasible j)) (mem_univ none)
  constructor
  · intro he
    refine le_antisymm (sup'_le _ _ ?_) a
    rintro (_ | i) _
    · exact le_rfl
    · exact (nonempty_iff_ne_empty.mp ⟨i.val,i.property⟩ he).elim
  · intro i hi
    let j : Option ↥(fractional M x) := some ⟨i,hi⟩
    have b : gain M (candidate M h.toFeasible j) ≤ rounded M h.toFeasible :=
      le_sup' (fun t => gain M (candidate M h.toFeasible t)) (mem_univ j)
    refine le_antisymm (sup'_le _ _ ?_) (max_le a b)
    rintro (_ | y) _
    · exact le_max_left _ _
    · have hy := card_le_one.mp (k3_mckp_at_most_d_fractional_components M h)
        y.val y.property i hi
      change gain M (solo M y.val) ≤ _
      rw [hy]
      exact le_max_right _ _

theorem k3_mckp_single_capacity_half_approx (M : MCKP m 1 P) {x : Point}
    (h : Basic M x) (opt : LPOptimal M x) :
    Fintype.card (Option ↥(fractional M x)) ≤ 2 ∧
    lpProfit M x / 2 ≤ rounded M h.toFeasible ∧
    ∀ a, IntegralFits M a → gain M a / 2 ≤ lpProfit M x / 2 := by
  obtain ⟨hc, _, hr, hi⟩ := k3_mckp_general_d_approx M h opt
  norm_num at hr hi
  exact ⟨hc,hr,hi⟩

end Relaxation

/-- Even an integral basic point can be arbitrarily worse than OPT when it
is not optimal for the relaxation. The single capacity here is tight at zero. -/
noncomputable def freeChoice (v : ℝ) (hv : 0 ≤ v) : MCKP 1 1 Bool where
  choices _ := {false,true}
  profit _ p := if p then v else 0
  charge _ _ _ := 0
  budget _ := 0
  blank _ := false
  available _ := by simp
  zeroProfit _ := rfl
  zeroCharge _ _ := rfl
  nonneg _ p _ := by cases p <;> simp [hv]
  costs _ _ _ _ := ⟨le_rfl, le_rfl⟩
  capacities _ := le_rfl

noncomputable def pureChoice (p : Bool) : Fin 1 → Bool → ℝ :=
  fun _ b => if b = p then 1 else 0

theorem free_choice_basic {v : ℝ} (hv : 0 ≤ v) (p : Bool) :
    Basic (freeChoice v hv) (pureChoice p) := by
  let L := freeChoice v hv
  let x := pureChoice p
  have hs (i : Fin 1) : support L x i = {p} := by
    ext b
    cases b <;> cases p <;> norm_num [support, L, x, pureChoice, freeChoice]
  have hsl : positiveSlacks L x = ∅ := by
    ext r
    simp [positiveSlacks, usage, mean, L, freeChoice]
  have right (a : ↥(positiveSlacks L x)) : False := by
    exact (Finset.nonempty_iff_ne_empty.mp ⟨a.val, a.property⟩) hsl
  have canon (a : ↥(activeProfiles L x)) : a.val = ⟨0,p⟩ := by
    have hm := (mem_sigma.mp a.property).2
    rw [hs, mem_singleton] at hm
    rcases a with ⟨⟨i,b⟩,_⟩
    change b = p at hm
    have hi : i = 0 := Subsingleton.elim _ _
    subst i b
    rfl
  constructor
  · constructor
    · intro i b _
      unfold pureChoice
      split <;> norm_num
    · intro i
      cases p <;> norm_num [pureChoice, freeChoice]
    · intro r
      simp [usage, mean, freeChoice]
  · rw [Fintype.linearIndependent_iff]
    intro w hw j
    rw [sum_eq_single j] at hw
    · have hj := congrFun hw (Sum.inl 0)
      cases j with
      | inl a =>
        have he : a.val.1 = 0 := Subsingleton.elim _ _
        simpa [basicColumn, he] using hj
      | inr a => exact (right a).elim
    · intro i _ hn
      exfalso
      apply hn
      cases i with
      | inr a => exact (right a).elim
      | inl a =>
        cases j with
        | inr b => exact (right b).elim
        | inl b => exact congrArg Sum.inl (Subtype.ext ((canon a).trans (canon b).symm))
    · simp

theorem nonoptimal_basic_rejection :
    let L := freeChoice 1 (by norm_num)
    Basic L (pureChoice false) ∧ Basic L (pureChoice true) ∧
    lpProfit L (pureChoice false) = 0 ∧ lpProfit L (pureChoice true) = 1 ∧
    ¬ LPOptimal L (pureChoice false) := by
  let L := freeChoice 1 (by norm_num)
  have hf := free_choice_basic (v := 1) (by norm_num) false
  have ht := free_choice_basic (v := 1) (by norm_num) true
  have a : lpProfit L (pureChoice false) = 0 := by norm_num [lpProfit, mean, L, freeChoice, pureChoice]
  have b : lpProfit L (pureChoice true) = 1 := by norm_num [lpProfit, mean, L, freeChoice, pureChoice]
  refine ⟨hf,ht,a,b,fun opt => ?_⟩
  have h : lpProfit L (pureChoice true) ≤ lpProfit L (pureChoice false) :=
    opt _ ht.toFeasible
  linarith

/-! ## C101. Objective and representation failures

A small exact instance, independent of any empirical page-size measurements.
Atoms 0 and 1 repeat a functional fact (three and two assertions respectively).
Atoms 2 and 3 are distinct sessions for one accumulative query term.
-/

def assertions : Selection (Fin 4) (Fin 7) (Fin 7) where
  bytes _ := 1
  slots _ := 0
  atoms g := {if g.val < 3 then 0 else if g.val < 5 then 1 else if g.val = 5 then 2 else 3}
  obligations := univ
  alternatives o := {o}
  reward _ := 1

def byTerm : Selection (Fin 4) (Fin 7) (Fin 7) :=
  { assertions with
    obligations := {0,5}
    alternatives o := if o = 0 then {0,1,2,3,4} else {5,6} }

def typedObligations : Selection (Fin 4) (Fin 7) (Fin 7) :=
  { assertions with
    obligations := {0,5,6}
    alternatives o := if o = 0 then {0,1,2,3,4} else {o} }

set_option maxHeartbeats 1000000 in
theorem c101a_typed_obligation_vs_assertion_and_term_collapse :
    optimum assertions 3 0 = 6 ∧
    value assertions {0,1,2} = 6 ∧ value assertions {0,2,3} = 5 ∧
    optimum byTerm 3 0 = 2 ∧ value byTerm {0,2} = 2 ∧ value byTerm {0,2,3} = 2 ∧
    optimum typedObligations 3 0 = 3 ∧ value typedObligations {0,2} = 2 ∧
    value typedObligations {0,2,3} = 3 ∧
    ∀ Z : Finset (Fin 4), Z.card ≤ 3 →
      (value assertions Z = 6 → 0 ∈ Z ∧ 1 ∈ Z ∧ ¬ (2 ∈ Z ∧ 3 ∈ Z)) ∧
      (value typedObligations Z = 3 ↔ (0 ∈ Z ∨ 1 ∈ Z) ∧ 2 ∈ Z ∧ 3 ∈ Z) := by
  decide

abbrev Vec := ℚ × ℚ

structure Channels where
  predicate : Vec
  argument : Vec
  role : Vec

def dot (a b : Vec) := a.1*b.1 + a.2*b.2

noncomputable def cosine (a b : Vec) :=
  (dot a b : ℝ) / (Real.sqrt (dot a a) * Real.sqrt (dot b b))

def squaredDistance (a b : Channels) :=
  dot (a.predicate-b.predicate) (a.predicate-b.predicate) +
  dot (a.argument-b.argument) (a.argument-b.argument) +
  dot (a.role-b.role) (a.role-b.role)

inductive Statement
  | actionSciFi | dramaRomcom | nateToJoanna | joannaToNate
  deriving DecidableEq

open Statement

def channels : Statement → Channels
  | actionSciFi => ⟨(1,0), (1,0), (1,0)⟩
  | dramaRomcom => ⟨(1,0), (0,1), (1,0)⟩
  | nateToJoanna => ⟨(0,1), (1,1), (1,0)⟩
  | joannaToNate => ⟨(0,1), (1,1), (0,1)⟩

set_option maxHeartbeats 800000 in
/-- Separation is a property of this finite witness. It confers no logical
identity authority on embeddings. -/
theorem c101b_three_channel_vs_predicate_cosine_collision :
    cosine (channels actionSciFi).predicate (channels dramaRomcom).predicate = 1 ∧
    cosine (channels nateToJoanna).predicate (channels joannaToNate).predicate = 1 ∧
    squaredDistance (channels actionSciFi) (channels dramaRomcom) = 2 ∧
    squaredDistance (channels nateToJoanna) (channels joannaToNate) = 2 ∧
    ∀ a b, (squaredDistance (channels a) (channels b) = 0 ↔ a = b) ∧
      (a ≠ b → 0 < squaredDistance (channels a) (channels b)) := by
  refine ⟨?_, ?_, ?_⟩
  · norm_num [cosine, dot, channels]
  · norm_num [cosine, dot, channels]
  · refine ⟨?_, ?_, ?_⟩
    · norm_num [squaredDistance, dot, channels]
    · norm_num [squaredDistance, dot, channels]
    · intro a b
      cases a <;> cases b <;> norm_num [squaredDistance, dot, channels]

end AlayaFormal.Stage5FrontierClosures.CapacitatedSubgraphSelection

end
