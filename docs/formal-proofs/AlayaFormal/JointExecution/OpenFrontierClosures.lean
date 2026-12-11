module

public import Mathlib
public import AlayaFormal.JointExecution.ConstructiveDiscoveryAndFootprint
public import AlayaFormal.JointExecution.CertifiedMetaScheduling
public import AlayaFormal.JointExecution.OperationalProbeAndEpochClosure

@[expose] public section

namespace AlayaFormal.JointExecution.OpenFrontiers

open scoped BigOperators

/-! ## Integer entropy potential -/

def plEntropyPot (W : Nat) : Nat :=
  if W = 0 then 0 else (Nat.log2 W + 2) * W - 2 ^ (Nat.log2 W + 1)

private theorem log_mono {a b : ℕ} (h : a ≤ b) : a.log2 ≤ b.log2 := by
  simpa only [Nat.log2_eq_log_two] using Nat.log_mono_right (b := 2) h

private theorem log_double {a : ℕ} (h : 0 < a) : (a * 2).log2 = a.log2 + 1 := by
  simpa only [Nat.log2_eq_log_two] using Nat.log_mul_base (by decide : 1 < 2) h.ne'

private theorem pow_bracket (n : ℕ) (h : 0 < n) :
    2 ^ n.log2 ≤ n ∧ n < 2 ^ (n.log2 + 1) := by
  rw [Nat.log2_eq_log_two]
  exact ⟨Nat.pow_log_le_self 2 h.ne', Nat.lt_pow_succ_log_self (by decide) n⟩

private theorem potential_balance {n : ℕ} (h : 0 < n) :
    plEntropyPot n + 2 ^ (n.log2 + 1) = (n.log2 + 2) * n := by
  have hp := (pow_bracket n h).1
  simp only [plEntropyPot, ite_eq_right h.ne', pow_succ]
  apply Nat.sub_add_cancel
  nlinarith only [hp, Nat.zero_le (n.log2 * n)]

theorem plEntropyPot_pow_two (k : Nat) : plEntropyPot (2 ^ k) = k * 2 ^ k := by
  have h := potential_balance (n := 2 ^ k) (by positivity)
  rw [Nat.log2_eq_log_two, Nat.log_pow (by decide), pow_succ] at h
  nlinarith only [h]

private theorem potential_succ (W : Nat) (hW : 0 < W) :
    plEntropyPot (W + 1) = plEntropyPot W + (Nat.log2 W + 2) := by
  have h := potential_balance hW
  have h' := potential_balance (n := W + 1) (by omega)
  obtain ⟨lo, hi⟩ := pow_bracket W hW
  by_cases he : W + 1 = 2 ^ (W.log2 + 1)
  · rw [he, plEntropyPot_pow_two]
    nlinarith only [h, he, congrArg (fun x => (W.log2 + 1) * x) he]
  · have eq : (W + 1).log2 = W.log2 := by
      rw [Nat.log2_eq_log_two (n := W+1)]
      exact Nat.log_eq_of_pow_le_of_lt_pow (m := W.log2) (by omega) (by omega)
    rw [eq] at h'
    nlinarith only [h, h']

theorem plEntropyPot_step_diff (W : Nat) (hW : 0 < W) :
    plEntropyPot (W + 1) - plEntropyPot W = Nat.log2 W + 2 := by
  rw [potential_succ W hW, Nat.add_sub_cancel_left]

theorem plEntropyPot_eq_sum_Ico (W : Nat) (hW : 0 < W) :
    plEntropyPot W = ∑ j ∈ Finset.Ico 1 W, (Nat.log2 j + 2) := by
  induction W, hW using Nat.le_induction with
  | base => decide
  | succ n hn ih => rw [potential_succ n hn, Finset.sum_Ico_succ_top hn, ih]

theorem plEntropyPot_external_overwrite (old new : ℕ) (ho : 2 ≤ old) (hn : 0 < new) :
    let drift := (plEntropyPot (new + 1) : ℤ) + plEntropyPot (old - 1) -
      (plEntropyPot new + plEntropyPot old)
    drift = (new.log2 : ℤ) - (old - 1).log2 ∧ drift ≤ new.log2 := by
  have h := potential_succ (old - 1) (by omega)
  rw [show old - 1 + 1 = old by omega] at h
  dsimp only
  rw [potential_succ new hn]
  omega

theorem plEntropyPot_split_superadditive (a b : Nat) (hab : a ≥ b) (hb : 0 < b) :
    plEntropyPot (a + b) - plEntropyPot a - plEntropyPot b ≥ b + 1 + Nat.log2 a := by
  induction b, hb using Nat.le_induction with
  | base =>
    rw [potential_succ a (by omega)]
    rw [show plEntropyPot (Nat.succ 0) = 0 by rfl]
    omega
  | succ b hb ih =>
    have prev := ih (by omega)
    have hl := log_mono (a := b * 2) (b := a+b) (by omega)
    rw [log_double hb] at hl
    rw [← Nat.add_assoc, potential_succ (a+b) (by omega), potential_succ b hb]
    omega

/-- A block can absorb the remaining blocks in any order once it dominates them. -/
theorem plEntropyPot_split_list (a : ℕ) (tail : List ℕ)
    (h : ∀ b ∈ tail, 0 < b ∧ b ≤ a) :
    tail.length + tail.sum + plEntropyPot a + (tail.map plEntropyPot).sum ≤
      plEntropyPot (a + tail.sum) := by
  induction tail generalizing a with
  | nil => simp
  | cons b bs ih =>
    obtain ⟨hb, hba⟩ := h b (by simp)
    have first := plEntropyPot_split_superadditive a b hba hb
    have rest := ih (a+b) fun c hc => ⟨(h c (by simp [hc])).1,
      (h c (by simp [hc])).2.trans (Nat.le_add_right _ _)⟩
    simp only [List.length_cons, List.sum_cons, List.map_cons, ← Nat.add_assoc]
    omega

private theorem potential_lower (a : ℕ) (ha : 0 < a) : a * a.log2 ≤ plEntropyPot a := by
  have h := potential_balance ha
  have h' := (pow_bracket a ha).1
  rw [pow_succ] at h
  nlinarith only [h, h']

private theorem potential_increment_upper (a b : ℕ) (hab : b ≤ a) (hb : 0 < b) :
    plEntropyPot (a+b) + 1 ≤ plEntropyPot a + b * (a.log2 + 3) := by
  induction b, hb using Nat.le_induction with
  | base => rw [potential_succ a (by omega)]; simp only [Nat.succ_mul, Nat.zero_mul, zero_add]; omega
  | succ b hb ih =>
    have prev := ih (by omega)
    have hl := log_mono (a := a+b) (b := a*2) (by omega)
    rw [log_double (by omega)] at hl
    rw [← Nat.add_assoc, potential_succ (a+b) (by omega), Nat.succ_mul]
    omega

private theorem merge_upper_strict (a b : ℕ) (hab : b ≤ a) (hb : 0 < b) :
    plEntropyPot (a+b) + 1 ≤ plEntropyPot a + plEntropyPot b +
      b * (a.log2 - b.log2 + 3) := by
  have ht := potential_increment_upper a b hab hb
  have hl := potential_lower b hb
  have he : a.log2 - b.log2 + b.log2 = a.log2 := Nat.sub_add_cancel (log_mono hab)
  nlinarith only [ht, hl, congrArg (b * ·) he]

theorem plEntropyPot_merge_upper (a b : Nat) (hab : a ≥ b) (hb : 0 < b) :
    plEntropyPot (a+b) - plEntropyPot a - plEntropyPot b ≤
      b * (Nat.log2 a - Nat.log2 b + 3) := by
  have := merge_upper_strict a b hab hb
  omega

theorem plEntropyPot_balanced_merge (a b : ℕ) (hab : b ≤ a) (hbal : a ≤ 2*b) (hb : 0 < b) :
    plEntropyPot (a+b) - plEntropyPot a - plEntropyPot b ≤ 4*b-1 := by
  have ht := merge_upper_strict a b hab hb
  have hl := log_mono (a := a) (b := b*2) (by omega)
  rw [log_double hb] at hl
  have hm := Nat.mul_le_mul_left b (show a.log2 - b.log2 + 3 ≤ 4 by omega)
  omega

/-- The incumbent contribution and the whole old potential have different jumps. -/
theorem c89_floor_log_cliff_vs_plEntropyPot (k M : ℕ) (hk : 2 ≤ k) (hM : 2^k ≤ M) :
    M * (2^k).log2 - M * (2^k-1).log2 = M ∧
    (M+1) * (2^k).log2 - (M * (2^k-1).log2 + 1 * Nat.log2 1) = M+k ∧
    plEntropyPot (M+1) - plEntropyPot M - plEntropyPot 1 = M.log2 + 2 := by
  obtain ⟨j, rfl⟩ := Nat.exists_eq_succ_of_ne_zero (show k ≠ 0 by omega)
  have hp : 0 < 2^j := by positivity
  have hlog : (2^(j+1)-1).log2 = j := by
    rw [Nat.log2_eq_log_two]
    apply Nat.log_eq_of_pow_le_of_lt_pow <;> rw [pow_succ] <;> omega
  have h' : (2 ^ (j+1)).log2 = j+1 := by rw [Nat.log2_eq_log_two, Nat.log_pow (by decide)]
  rw [hlog, h', plEntropyPot_step_diff M (by rw [pow_succ] at hM; omega)]
  change _ ∧ _ - (_ + 1 * 0) = _ ∧ _ - 0 = _
  simp only [Nat.mul_add, Nat.add_mul, Nat.mul_one, Nat.one_mul]
  omega

theorem c89_numerical_separation :
    1024 * (4 : ℕ).log2 - 1024 * (3 : ℕ).log2 = 1024 ∧
    1025 * (4 : ℕ).log2 - 1024 * (3 : ℕ).log2 = 1026 ∧
    plEntropyPot 1025 - plEntropyPot 1024 - plEntropyPot 1 = 12 := by decide

/-! ## Anchored expansions over dependent finite product domains -/

section Product
open ConstructiveDiscovery
variable {ι : Type} [DecidableEq ι] {D : ι → Type}

def mixAssign (z x : ∀ i, D i) (T : Finset ι) : ∀ i, D i :=
  fun i => if i ∈ T then x i else z i

def anchoredMobius (z : ∀ i, D i) (f : (∀ i, D i) → Rat) (S : Finset ι)
    (x : ∀ i, D i) : Rat := mobius (fun T => f (mixAssign z x T)) S

def DependsOn (C : Finset ι) (g : (∀ i, D i) → ℚ) :=
  ∀ x y, (∀ i ∈ C, x i = y i) → g x = g y

theorem anchoredMobius_depends_only_on (z : ∀ i, D i) (f : (∀ i, D i) → ℚ) (S : Finset ι) :
    DependsOn S (anchoredMobius z f S) := by
  intro x y h
  apply mobius_congr
  intro T ht
  congr 1
  funext i
  by_cases hi : i ∈ T
  · simp [mixAssign, hi, h i (ht hi)]
  · simp [mixAssign, hi]

private theorem cancel_coord (z x : ∀ i, D i) (f : (∀ i, D i) → ℚ)
    {S : Finset ι} {i : ι} (hi : i ∈ S)
    (h : ∀ T, f (mixAssign z x (insert i T)) = f (mixAssign z x T)) :
    anchoredMobius z f S x = 0 := by
  unfold anchoredMobius
  conv_lhs => arg 2; rw [← Finset.insert_erase hi]
  rw [mobius_insert _ _ (Finset.notMem_erase _ _)]
  exact sub_eq_zero.mpr (mobius_congr fun T _ => h T)

theorem anchoredMobius_zero_marginal (z x : ∀ i, D i) (f : (∀ i, D i) → ℚ)
    (S : Finset ι) (h : ∃ i ∈ S, x i = z i) : anchoredMobius z f S x = 0 := by
  obtain ⟨i, hi, he⟩ := h
  apply cancel_coord z x f hi
  intro T
  congr 1
  funext j
  by_cases hj : j = i
  · subst j; simp [mixAssign, he]
  · simp [mixAssign, hj]

private theorem local_zero (z x : ∀ i, D i) {g : (∀ i, D i) → ℚ}
    {C S : Finset ι} (hg : DependsOn C g) (hs : ¬ S ⊆ C) : anchoredMobius z g S x = 0 := by
  obtain ⟨i, hi, hc⟩ := Finset.not_subset.mp hs
  apply cancel_coord z x g hi
  intro T
  apply hg
  intro j hj
  have hji : j ≠ i := fun e => hc (e ▸ hj)
  simp [mixAssign, hji]

theorem anchoredMobius_local_update_support (z : ∀ i, D i) (f f' g : (∀ i, D i) → ℚ)
    (C : Finset ι) (hg : DependsOn C g) (he : f' = f + g) :
    ∀ S, ¬ S ⊆ C → ∀ x, anchoredMobius z f' S x = anchoredMobius z f S x := by
  rintro S hs x
  subst f'
  change mobius (fun T => f (mixAssign z x T) + g (mixAssign z x T)) S = _
  rw [mobius_add]
  change _ + anchoredMobius z g S x = _
  rw [local_zero z x hg hs, add_zero]
  rfl

variable [Fintype ι]

theorem anchoredMobius_inversion (z : ∀ i, D i) (f : (∀ i, D i) → ℚ) (x : ∀ i, D i) :
    ∑ S : Finset ι, anchoredMobius z f S x = f x := by
  have hu : mixAssign z x Finset.univ = x := by funext i; simp [mixAssign]
  simpa [zeta, anchoredMobius, hu] using zeta_mobius (fun T => f (mixAssign z x T)) Finset.univ

/-- A constant and a sum of local functions on sets satisfying the given shape constraint. -/
def LocalExpansion (allowed : Finset ι → Prop) (f : (∀ i, D i) → ℚ) :=
  ∃ g : Finset ι → (∀ i, D i) → ℚ, (∀ T, DependsOn T (g T)) ∧
    (∀ T, ¬ allowed T → ∀ x, g T x = 0) ∧ ∀ x, ∑ T, g T x = f x

omit [Fintype ι] in
private theorem mobius_sum {J : Type} (s : Finset J) (z x : ∀ i, D i)
    (g : J → (∀ i, D i) → ℚ) (S : Finset ι) :
    anchoredMobius z (fun y => ∑ j ∈ s, g j y) S x = ∑ j ∈ s, anchoredMobius z (g j) S x := by
  unfold anchoredMobius mobius
  simp_rw [Finset.mul_sum]
  rw [Finset.sum_comm]

private theorem local_expansion_iff (allowed : Finset ι → Prop)
    (down : ∀ {S T}, S ⊆ T → allowed T → allowed S)
    (z : ∀ i, D i) (f : (∀ i, D i) → ℚ) :
    (∀ S, ¬ allowed S → ∀ x, anchoredMobius z f S x = 0) ↔ LocalExpansion allowed f := by
  constructor
  · intro h
    exact ⟨anchoredMobius z f, anchoredMobius_depends_only_on z f, h, anchoredMobius_inversion z f⟩
  · rintro ⟨g, hg, hz, hsum⟩ S hs x
    rw [← show (fun y => ∑ T, g T y) = f from funext hsum, mobius_sum]
    apply Finset.sum_eq_zero
    intro T _
    by_cases ht : allowed T
    · exact local_zero z x (hg T) (fun hst => hs (down hst ht))
    · simp [anchoredMobius, mobius, hz T ht]

def AnchoredDegreeLE (z : ∀ i, D i) (f : (∀ i, D i) → ℚ) (w : Nat) :=
  ∀ S : Finset ι, w < S.card → ∀ x, anchoredMobius z f S x = 0

def DecomposableDegreeLE (f : (∀ i, D i) → ℚ) (w : ℕ) :=
  LocalExpansion (fun S => S.card ≤ w) f

theorem anchored_degree_iff_decomposable (z : ∀ i, D i) (f : (∀ i, D i) → ℚ) (w : ℕ) :
    AnchoredDegreeLE z f w ↔ DecomposableDegreeLE f w := by
  simpa only [AnchoredDegreeLE, DecomposableDegreeLE, not_le] using
    local_expansion_iff (fun S : Finset ι => S.card ≤ w)
      (fun hst ht => (Finset.card_le_card hst).trans ht) z f

theorem general_anchored_mobius_degree_invariant
    {ι : Type} [Fintype ι] [DecidableEq ι] {D : ι → Type} [∀ i, Fintype (D i)] [∀ i, DecidableEq (D i)]
    (z₁ z₂ : ∀ i, D i) (f : (∀ i, D i) → Rat) (w : Nat) :
    AnchoredDegreeLE z₁ f w ↔ AnchoredDegreeLE z₂ f w :=
  (anchored_degree_iff_decomposable z₁ f w).trans (anchored_degree_iff_decomposable z₂ f w).symm

def SupportHyperedge (z : ∀ i, D i) (f : (∀ i, D i) → ℚ) (S : Finset ι) :=
  2 ≤ S.card ∧ ∃ x, anchoredMobius z f S x ≠ 0

def ClassLocal (R : Setoid ι) (T : Finset ι) := ∀ i ∈ T, ∀ j ∈ T, R.r i j

def Separates (R : Setoid ι) (z : ∀ i, D i) (f : (∀ i, D i) → ℚ) :=
  ∀ S, SupportHyperedge z f S → ClassLocal R S

theorem support_separates_iff_class_expansion (R : Setoid ι) (z : ∀ i, D i)
    (f : (∀ i, D i) → ℚ) : Separates R z f ↔ LocalExpansion (ClassLocal R) f := by
  rw [← local_expansion_iff _ (fun hst ht i hi j hj => ht i (hst hi) j (hst hj)) z]
  constructor
  · intro h S hs x
    by_contra hne
    apply hs
    apply h S
    refine ⟨?_, x, hne⟩
    by_contra! hsmall
    apply hs
    intro i hi j hj
    have he := Finset.card_le_one.mp (show S.card ≤ 1 by omega) i hi j hj
    exact he ▸ R.refl _
  · intro h S he
    by_contra hs
    obtain ⟨x, hx⟩ := he.2
    exact hx (h S hs x)

noncomputable def classBlock (R : Setoid ι) (i : ι) : Finset ι :=
  open Classical in Finset.univ.filter (R.r i)

/-- One summand per distinct class, with the empty set indexing the constant. -/
def ClassDecomposition (R : Setoid ι) (f : (∀ i, D i) → ℚ) :=
  ∃ g : Finset ι → (∀ i, D i) → ℚ, (∀ C, DependsOn C (g C)) ∧
    (∀ C, C ≠ ∅ → (∀ i, C ≠ classBlock R i) → ∀ x, g C x = 0) ∧
    ∀ x, ∑ C, g C x = f x

theorem support_separates_iff_class_decomposition (R : Setoid ι) (z : ∀ i, D i)
    (f : (∀ i, D i) → ℚ) : Separates R z f ↔ ClassDecomposition R f := by
  classical
  rw [support_separates_iff_class_expansion]
  constructor
  · rintro ⟨g,hg,hz,hs⟩
    let owner (S : Finset ι) := if h : S.Nonempty then classBlock R h.choose else ∅
    let group (C : Finset ι) (x : ∀ i, D i) := ∑ S ∈ Finset.univ.filter (fun S => owner S = C), g S x
    refine ⟨group, ?_, ?_, ?_⟩
    · intro C x y eqOn
      apply Finset.sum_congr rfl
      intro S hS
      by_cases hloc : ClassLocal R S
      · apply hg S
        intro i hi
        apply eqOn
        rw [← (Finset.mem_filter.mp hS).2]
        have ne : S.Nonempty := ⟨i,hi⟩
        simp only [owner, dite_eq_left ne, classBlock, Finset.mem_filter, Finset.mem_univ, true_and]
        exact hloc ne.choose ne.choose_spec i hi
      · rw [hz S hloc x,hz S hloc y]
    · intro C hC hcl x
      apply Finset.sum_eq_zero
      intro S hs'
      have he := (Finset.mem_filter.mp hs').2
      by_cases h : S.Nonempty
      · exact False.elim (hcl h.choose (by simpa [owner,h] using he.symm))
      · exact False.elim (hC (by simpa [owner,h] using he.symm))
    · intro x
      exact (Finset.sum_fiberwise Finset.univ owner (fun S => g S x)).trans (hs x)
  · rintro ⟨g,hg,hz,hs⟩
    refine ⟨g,hg,?_,hs⟩
    intro C hC
    apply hz C
    · rintro rfl; exact hC (by simp [ClassLocal])
    · rintro i rfl
      apply hC
      intro j hj k hk
      exact R.trans (R.symm (Finset.mem_filter.mp hj).2) (Finset.mem_filter.mp hk).2

/-- Intersection of every equivalence relation containing each support edge. -/
def SupportComponents (z : ∀ i, D i) (f : (∀ i, D i) → ℚ) : Setoid ι where
  r i j := ∀ R : Setoid ι, Separates R z f → R.r i j
  iseqv := ⟨fun i R _ => R.refl i, fun h R hs => R.symm (h R hs),
    fun h k R hs => R.trans (h R hs) (k R hs)⟩

theorem general_anchored_mobius_components_invariant (z₁ z₂ : ∀ i, D i) (f : (∀ i, D i) → ℚ) :
    SupportComponents z₁ f = SupportComponents z₂ f := by
  apply Setoid.ext
  intro i j
  have he (R : Setoid ι) : Separates R z₁ f ↔ Separates R z₂ f :=
    (support_separates_iff_class_expansion R z₁ f).trans
      (support_separates_iff_class_expansion R z₂ f).symm
  exact ⟨fun h R hs => h R ((he R).mpr hs), fun h R hs => h R ((he R).mp hs)⟩

variable [∀ i, Fintype (D i)] [∀ i, DecidableEq (D i)]

theorem anchoredQueryCount (z : ∀ i, D i) (w : ℕ) :
    (Finset.univ.filter (fun x : ∀ i, D i => (Finset.univ.filter (fun i => x i ≠ z i)).card ≤ w)).card =
    ∑ S ∈ Finset.univ.filter (fun S : Finset ι => S.card ≤ w), ∏ i ∈ S, (Fintype.card (D i)-1) := by
  classical
  let supp (x : ∀ i, D i) := Finset.univ.filter fun i => x i ≠ z i
  let supports := Finset.univ.filter fun S : Finset ι => S.card ≤ w
  have count := Finset.sum_card_fiberwise_eq_card_filter (Finset.univ : Finset (∀ i, D i)) supports supp
  have hcount : (Finset.univ.filter (fun x : ∀ i, D i => (supp x).card ≤ w)).card =
      ∑ S ∈ supports, (Finset.univ.filter fun x => supp x = S).card := by
    simpa [supports] using count.symm
  refine hcount.trans (Finset.sum_congr rfl fun S _ => ?_)
  let dom (i : ι) : Finset (D i) := if i ∈ S then Finset.univ.erase (z i) else {z i}
  have fiber : (Finset.univ.filter fun x => supp x = S) = Fintype.piFinset dom := by
    ext x
    simp only [Finset.mem_filter, Finset.mem_univ, true_and, Fintype.mem_piFinset]
    constructor
    · intro h i
      have hi : i ∈ S ↔ x i ≠ z i := by rw [← h]; simp [supp]
      by_cases hm : i ∈ S <;> simp_all [dom]
    · intro h
      ext i
      specialize h i
      by_cases hi : i ∈ S <;> simp_all [dom, supp]
  rw [fiber, Fintype.card_piFinset]
  simp only [dom, apply_ite Finset.card, Finset.card_erase_of_mem (Finset.mem_univ _),
    Finset.card_univ, Finset.card_singleton, ← Finset.prod_filter]
  simp

end Product

def bitSquare (v : ℚ) (x : Fin 2 → Bool) : ℚ :=
  if x 0 then (if x 1 then v else 4) else (if x 1 then 1 else 0)

private theorem cross_bit (v : ℚ) :
    anchoredMobius (fun _ => false) (bitSquare v) Finset.univ (fun _ => true) = v-5 := by
  have hu : (Finset.univ : Finset (Fin 2)) = {0,1} := by decide
  have hp : ({0,1} : Finset (Fin 2)).powerset = {∅, {0}, {1}, {0,1}} := by decide
  rw [anchoredMobius, ConstructiveDiscovery.mobius, hu, hp]
  rw [Finset.sum_insert (by decide), Finset.sum_insert (by decide), Finset.sum_insert (by decide), Finset.sum_singleton]
  norm_num [mixAssign, bitSquare]; ring

private theorem one_factor_degree {A : Type} (z : Fin 1 → A) (f : (Fin 1 → A) → ℚ) :
    AnchoredDegreeLE z f 1 := by
  intro S hs
  have h := Finset.card_le_univ S
  simp at h
  omega

theorem c90_ternary_vs_binary_bitsplit (v : ℚ) (hv : v ≠ 5) :
    AnchoredDegreeLE (fun _ : Fin 1 => (0 : Fin 3)) (fun x => ((x 0).val : ℚ)^2) 1 ∧
    anchoredMobius (fun _ => false) (bitSquare v) Finset.univ (fun _ => true) = v-5 ∧ v-5 ≠ 0 :=
  ⟨one_factor_degree _ _, cross_bit _, sub_ne_zero.mpr hv⟩

theorem c90_four_state_bijection :
    AnchoredDegreeLE (fun _ : Fin 1 => (0 : Fin 4)) (fun x => ((x 0).val : ℚ)^2) 1 ∧
    anchoredMobius (fun _ => false) (bitSquare 9) Finset.univ (fun _ => true) = 4 :=
  ⟨one_factor_degree _ _, (cross_bit 9).trans (by norm_num)⟩

def bitsToFour (x : Fin 2 → Bool) : Fin 4 :=
  if x 0 then (if x 1 then 3 else 2) else (if x 1 then 1 else 0)

def fourToBits (n : Fin 4) (i : Fin 2) : Bool :=
  if i = 0 then decide (2 ≤ n.val) else decide (n.val % 2 = 1)

def fourBitEquiv : Fin 4 ≃ (Fin 2 → Bool) where
  toFun := fourToBits
  invFun := bitsToFour
  left_inv := by decide
  right_inv := by decide

theorem square_under_bit_bijection (x : Fin 2 → Bool) :
    ((fourBitEquiv.symm x).val : ℚ)^2 = bitSquare 9 x := by
  change ((bitsToFour x).val : ℚ)^2 = bitSquare 9 x
  cases h : x 0 <;> cases h' : x 1 <;> norm_num [bitsToFour, bitSquare, h, h']

/-! ## Observable projection and lease timing -/

def BlockUniform {X O : Type} (step : X → X) (obs : X → O) (block : Set X) :=
  (∀ x ∈ block, ∀ y ∈ block, obs x = obs y) ∧ ∀ x ∈ block, step x ∈ block

theorem d3_lossy_merge_without_projection_resplits :
    ¬ BlockUniform id id (Set.univ : Set Bool) ∧
    BlockUniform id id {false} ∧ BlockUniform id id {true} := by
  refine ⟨fun h => Bool.false_ne_true (h.1 false trivial true trivial), ?_, ?_⟩ <;>
    simp [BlockUniform]

theorem d3_lossy_merge_with_atomic_projection_stable :
    BlockUniform (fun _ : Bool => false) (fun _ : Bool => false) Set.univ := by
  simp [BlockUniform]

theorem d3_barrier_refinement (x : Bool) :
    Finset.univ.filter (fun y : Bool => id y = id x) = {x} ∧
    Finset.univ.filter (fun _y : Bool => (fun _ : Bool => false) x = false) = Finset.univ := by
  cases x <;> decide

open MetaScheduling

theorem d5_preservice_rent_two_competitive (B : ℚ) (rs : List ℚ)
    (hB : 0 < B) (hr : ∀ r ∈ rs, 0 ≤ r) :
    (leaseScan B 0 rs).1 ≤ 2 * min rs.sum B ∧
    (leaseScan B 0 rs).1 < 2 * min rs.sum B + B ∧ (leaseScan B 0 rs).1 < 2*B := by
  have h := leaseScan_spec B 0 rs hB (le_refl _) hB hr
  have h0 := List.sum_nonneg hr
  cases hs : (leaseScan B 0 rs).2 <;> simp [hs] at h
  · rw [min_eq_left h.2.le, h.1]
    grind
  · rw [min_eq_right h.1]
    grind

def postLease (B paid : ℚ) : List ℚ → ℚ
  | [] => paid
  | r :: rs => if B ≤ paid+r then paid+r+B else postLease B (paid+r) rs

theorem d5_postservice_unbounded_burst (K : ℕ) (hK : 1 ≤ K) (B : ℚ) (hB : 0 < B) :
    postLease B 0 [(K : ℚ)*B] = (K+1 : ℚ)*B ∧ min ((K : ℚ)*B) B = B := by
  have hk' : (1 : ℚ) ≤ K := by exact_mod_cast hK
  have hk : B ≤ (K : ℚ)*B := by nlinarith
  simp [postLease, hk, add_mul]

private theorem post_spec (B paid : ℚ) (rs : List ℚ) (hp : 0 ≤ paid) (hlt : paid < B)
    (hr : ∀ r ∈ rs, 0 ≤ r ∧ r ≤ B) :
    (paid + rs.sum < B ∧ postLease B paid rs = paid + rs.sum) ∨
    (B ≤ paid + rs.sum ∧ postLease B paid rs < 3*B) := by
  induction rs generalizing paid with
  | nil => simp [postLease, hlt]
  | cons r rs ih =>
    obtain ⟨hr0, hrB⟩ := hr r (by simp)
    have ht : ∀ x ∈ rs, 0 ≤ x ∧ x ≤ B := fun x hx => hr x (by simp [hx])
    have hsum := List.sum_nonneg fun x hx => (ht x hx).1
    by_cases hs : B ≤ paid+r
    · right
      simp only [postLease, ite_eq_left hs, List.sum_cons]
      constructor <;> linarith
    · simpa [postLease, hs, add_assoc] using ih (paid+r) (by linarith) (lt_of_not_ge hs) ht

theorem d5_postservice_capped_three_competitive (B : ℚ) (rs : List ℚ) (hB : 0 < B)
    (hr : ∀ r ∈ rs, 0 ≤ r ∧ r ≤ B) : postLease B 0 rs ≤ 3*min rs.sum B := by
  have h := post_spec B 0 rs (le_refl _) hB hr
  simp only [zero_add] at h
  obtain ⟨hs, he⟩ | ⟨hs, he⟩ := h
  · rw [min_eq_left hs.le, he]
    have := List.sum_nonneg fun x hx => (hr x hx).1
    linarith
  · rw [min_eq_right hs]; exact he.le

theorem capped_lease_tight (B ε : ℚ) (hε : 0 < ε) (hle : ε ≤ B) :
    postLease B 0 [B-ε,B] = 3*B-ε ∧ min ([B-ε,B] : List ℚ).sum B = B := by
  simp [postLease, show ¬ B ≤ B-ε by linarith, show B ≤ B-ε+B by linarith]
  ring

theorem postservice_empty_burst (B : ℚ) (hB : 0 < B) :
    postLease B 0 [0] = 0 ∧ min 0 B = 0 := by simp [postLease, hB, hB.le]

/-! ## Reset separators and local surgery in finite rooted trees -/

section Reset

/-- After clamping, each live vertex has an epoch and a distinct slot within it.
Epochs may be arbitrarily numerous. -/
theorem op1_reset_barrier_uniform_width_cap {V : Type} [Fintype V] [DecidableEq V]
    (H ℓ cap sep : ℕ) (epoch : V → Fin H) (slot : V → Fin ℓ × Fin cap)
    (uniqueSlot : Function.Injective (fun v => (epoch v, slot v)))
    (adj : V → V → Prop) (causal : ∀ u v, adj u v → epoch u = epoch v)
    (u : V) (barrier : Finset V) (hsep : barrier.card ≤ sep) :
    let comp := @Finset.filter V (Relation.ReflTransGen adj u) (Classical.decPred _) Finset.univ
    comp.card ≤ ℓ*cap ∧ (comp ∪ barrier).card ≤ ℓ*cap+sep := by
  classical
  let comp := Finset.univ.filter fun v => Relation.ReflTransGen adj u v
  have same (v : V) (h : Relation.ReflTransGen adj u v) : epoch u = epoch v := by
    induction h with
    | refl => rfl
    | tail _ he ih => exact ih.trans (causal _ _ he)
  have inj : Set.InjOn slot (comp : Set V) := by
    intro a ha b hb he
    apply uniqueSlot
    exact Prod.ext ((same a (Finset.mem_filter.mp ha).2).symm.trans
      (same b (Finset.mem_filter.mp hb).2)) he
  have hcard : comp.card ≤ ℓ*cap := by
    rw [← Finset.card_image_of_injOn inj]
    simpa using Finset.card_le_univ (comp.image slot)
  exact ⟨hcard, (Finset.card_union_le _ _).trans (Nat.add_le_add hcard hsep)⟩

private theorem no_crossing_epoch_boundary (ℓ t s : ℕ) (hℓ : 0 < ℓ)
    (hs : s % ℓ ≠ 0) (localStep : s ≤ t+1) : s/ℓ ≤ t/ℓ := by
  have upper : t < (t/ℓ+1)*ℓ := (Nat.div_lt_iff_lt_mul hℓ).mp (Nat.lt_succ_self _)
  have strict : s < (t/ℓ+1)*ℓ := by
    apply lt_of_le_of_ne (by omega)
    rintro eq
    exact hs (by rw [eq, Nat.mul_mod_left])
  exact Nat.le_of_lt_succ ((Nat.div_lt_iff_lt_mul hℓ).mpr strict)

/-- Time runs through 0,...,H. At multiples of the period, every variable is
clamped. Local time edges may be arbitrary within or between adjacent ticks. -/
theorem periodic_clamping_bounds_components (H ℓ cap : ℕ) (hℓ : 0 < ℓ)
    (raw : (Fin (H+1) × Fin cap) → (Fin (H+1) × Fin cap) → Prop)
    (localTime : ∀ a b, raw a b → a.1.val ≤ b.1.val+1 ∧ b.1.val ≤ a.1.val+1)
    (u : {x : Fin (H+1) × Fin cap // x.1.val % ℓ ≠ 0}) :
    (@Finset.filter _ (Relation.ReflTransGen (fun a b : {x : Fin (H+1) × Fin cap // x.1.val % ℓ ≠ 0} =>
      raw a.val b.val) u) (Classical.decPred _) Finset.univ).card ≤ ℓ*cap := by
  classical
  let V := {x : Fin (H+1) × Fin cap // x.1.val % ℓ ≠ 0}
  let epoch (a : V) : Fin (H+1) := ⟨a.val.1.val/ℓ, lt_of_le_of_lt (Nat.div_le_self _ _) a.val.1.isLt⟩
  let slot (a : V) : Fin ℓ × Fin cap := (⟨a.val.1.val % ℓ, Nat.mod_lt _ hℓ⟩,a.val.2)
  have unique : Function.Injective (fun a : V => (epoch a, slot a)) := by
    intro a b eq
    have sameQ : a.val.1.val/ℓ = b.val.1.val/ℓ := congrArg (fun p : Fin (H+1) × (Fin ℓ × Fin cap) => p.1.val) eq
    have sameR : a.val.1.val%ℓ = b.val.1.val%ℓ := congrArg (fun p : Fin (H+1) × (Fin ℓ × Fin cap) => p.2.1.val) eq
    apply Subtype.ext
    apply Prod.ext
    · apply Fin.ext
      simpa only [sameQ,sameR,Nat.mod_add_div] using (Nat.mod_add_div a.val.1.val ℓ).symm
    · exact congrArg (fun p : Fin (H+1) × (Fin ℓ × Fin cap) => p.2.2) eq
  have same (a b : V) (h : raw a.val b.val) : epoch a = epoch b := by
    obtain ⟨hab,hba⟩ := localTime _ _ h
    exact Fin.ext (le_antisymm (no_crossing_epoch_boundary ℓ _ _ hℓ a.property hab)
      (no_crossing_epoch_boundary ℓ _ _ hℓ b.property hba))
  exact (op1_reset_barrier_uniform_width_cap (H+1) ℓ cap 0 epoch slot unique
    (fun a b => raw a.val b.val) same u ∅ (by simp)).1

/-- In the absence of reset vertices, consecutive ticks already connect the
whole horizon. This counts connected vertices; C85(b)'s shift register counts
distinguishable histories. -/
theorem unclamped_horizon_component (H : ℕ) :
    (@Finset.filter (Fin (H+1)) (Relation.ReflTransGen (fun a b : Fin (H+1) => b.val = a.val+1) 0)
      (Classical.decPred _) Finset.univ).card = H+1 := by
  classical
  have reach (n : ℕ) (hn : n < H+1) :
      Relation.ReflTransGen (fun a b : Fin (H+1) => b.val = a.val+1) 0 ⟨n,hn⟩ := by
    induction n with
    | zero => exact .refl
    | succ n ih => exact (ih (by omega)).tail rfl
  have eq : (@Finset.filter (Fin (H+1)) (Relation.ReflTransGen (fun a b : Fin (H+1) => b.val = a.val+1) 0)
      (Classical.decPred _) Finset.univ) = Finset.univ := Finset.filter_true_of_mem fun v _ => reach v.val v.isLt
  simp [eq]

end Reset

section Tree
variable {V : Type} [Fintype V] [SemilatticeInf V] [OrderBot V] [DecidableEq V]
variable [DecidableLE V]

/-- The ancestors of a vertex form a chain, with the root least and meet as LCA. -/
def TreeOrder (V : Type) [PartialOrder V] := ∀ a b q : V, a ≤ q → b ≤ q → a ≤ b ∨ b ≤ a

def Region (top : V) (T : Finset V) := top ∈ T ∧ ∀ q ∈ T, top ≤ q ∧
  ∀ y, top ≤ y → y ≤ q → y ∈ T

noncomputable def nodeDepth (q : V) := (@Finset.filter V (· < q) (Classical.decPred _) Finset.univ).card

omit [OrderBot V] [DecidableEq V] [DecidableLE V] in
private theorem depth_lt {x y : V} (h : x < y) : nodeDepth x < nodeDepth y := by
  classical
  apply Finset.card_lt_card
  apply Finset.ssubset_iff_of_subset (show (Finset.univ.filter fun z => z < x) ⊆
      Finset.univ.filter fun z => z < y from fun z hz => by
        simpa using lt_trans (Finset.mem_filter.mp hz).2 h) |>.mpr
  exact ⟨x, by simp [h], by simp⟩

variable {I : Type} [DecidableEq I]

omit [OrderBot V] [DecidableEq I] [DecidableLE V] in
theorem tree_subtree_helly (tree : TreeOrder V) (S : Finset I) (hs : S.Nonempty)
    (top : I → V) (T : I → Finset V) (region : ∀ i ∈ S, Region (top i) (T i))
    (pairwise : ∀ i ∈ S, ∀ j ∈ S, (T i ∩ T j).Nonempty) :
    ∃ i ∈ S, (∀ j ∈ S, nodeDepth (top j) ≤ nodeDepth (top i)) ∧ ∀ j ∈ S, top i ∈ T j := by
  classical
  obtain ⟨i, hi, deep⟩ := S.exists_max_image (fun k => nodeDepth (top k)) hs
  refine ⟨i, hi, deep, ?_⟩
  intro j hj
  obtain ⟨q, hq⟩ := pairwise i hi j hj
  obtain ⟨hqi, hqj⟩ := Finset.mem_inter.mp hq
  obtain ⟨hit, _⟩ := (region i hi).2 q hqi
  obtain ⟨hjt, path⟩ := (region j hj).2 q hqj
  apply path _ _ hit
  rcases tree _ _ q hjt hit with h|h
  · exact h
  · rcases h.eq_or_lt with he|hlt
    · exact he.ge
    · exact False.elim ((not_lt_of_ge (deep j hj)) (depth_lt hlt))

def HullCandidate (S : Finset I) (T : I → Finset V) (p : V × Finset V) :=
  Region p.1 p.2 ∧ ∀ i ∈ S, (T i ∩ p.2).Nonempty

omit [DecidableLE V] [DecidableEq I] in
/-- Minimize the number of nodes in a connected set touching every subtree.
Overlapping subtrees can have several minimum connectors. -/
theorem exists_min_connector (S : Finset I) (T : I → Finset V)
    (hne : ∀ i ∈ S, (T i).Nonempty) : ∃ p, HullCandidate S T p ∧
      ∀ q, HullCandidate S T q → p.2.card ≤ q.2.card := by
  classical
  let candidates := Finset.univ.filter (HullCandidate S T)
  have hall : HullCandidate S T (⊥, Finset.univ) := by
    refine ⟨⟨Finset.mem_univ _, fun q _ => ⟨bot_le, fun y _ _ => Finset.mem_univ y⟩⟩, ?_⟩
    simpa using hne
  have nonempty : candidates.Nonempty := ⟨_, Finset.mem_filter.mpr ⟨Finset.mem_univ _, hall⟩⟩
  obtain ⟨p, h, hm⟩ := candidates.exists_min_image (fun p => p.2.card) nonempty
  exact ⟨p, (Finset.mem_filter.mp h).2, fun q hq => hm q (Finset.mem_filter.mpr ⟨Finset.mem_univ _,hq⟩)⟩

noncomputable def steinerHull (S : Finset I) (T : I → Finset V)
    (hne : ∀ i ∈ S, (T i).Nonempty) := Classical.choose (exists_min_connector S T hne)

omit [DecidableLE V] [DecidableEq I] in
theorem steinerHull_spec (S : Finset I) (T : I → Finset V) (hne : ∀ i ∈ S, (T i).Nonempty) :
    let p := steinerHull S T hne
    HullCandidate S T p ∧ ∀ q, HullCandidate S T q → p.2.card ≤ q.2.card := by
  exact Classical.choose_spec (exists_min_connector S T hne)

/-- If the connector's top is already covered, the path adds zero vertices.
Otherwise its unique downward path ends at the old subtree's top. -/
def repairedRegion (u t : V) (T : Finset V) : Finset V :=
  if u ≤ t then T ∪ (Finset.univ.filter fun y => u ≤ y ∧ y ≤ t) else T

omit [OrderBot V] in
theorem steiner_path_repair (tree : TreeOrder V) {u t : V} {H T : Finset V}
    (hh : Region u H) (ht : Region t T) (hit : (T ∩ H).Nonempty) :
    u ∈ repairedRegion u t T ∧ Region (if u ≤ t then u else t) (repairedRegion u t T) ∧
      repairedRegion u t T ⊆ T ∪ H := by
  classical
  obtain ⟨q, hq⟩ := hit
  obtain ⟨hqT, hqH⟩ := Finset.mem_inter.mp hq
  obtain ⟨huq, inH⟩ := hh.2 q hqH
  obtain ⟨htq, inT⟩ := ht.2 q hqT
  by_cases hut : u ≤ t
  · simp only [repairedRegion, ite_eq_left hut]
    have hu : u ∈ T ∪ Finset.univ.filter (fun y => u ≤ y ∧ y ≤ t) := by simp [hut]
    refine ⟨hu, ⟨hu, ?_⟩, ?_⟩
    · intro x hx
      rcases Finset.mem_union.mp hx with hx|hx
      · obtain ⟨htx, path⟩ := ht.2 x hx
        refine ⟨hut.trans htx, fun y huy hyx => ?_⟩
        rcases tree t y x htx hyx with hty|hyt
        · exact Finset.mem_union_left _ (path y hty hyx)
        · exact Finset.mem_union_right _ (by simp [huy,hyt])
      · obtain ⟨hux, hxt⟩ := (Finset.mem_filter.mp hx).2
        exact ⟨hux, fun y huy hyx => Finset.mem_union_right _ (by simp [huy, hyx.trans hxt])⟩
    · apply Finset.union_subset_union_right
      intro y hy
      obtain ⟨huy,hyt⟩ := (Finset.mem_filter.mp hy).2
      exact inH y huy (hyt.trans htq)
  · have htu := (tree u t q huq htq).resolve_left hut
    have hu := inT u htu huq
    simp only [repairedRegion, ite_eq_right hut]
    exact ⟨hu, ht, Finset.subset_union_left⟩

end Tree

/-! ### Epoch path decomposition after restoring a separator -/

section EpochBags
variable {V : Type} [Fintype V] [DecidableEq V] {H : ℕ}

/-- Live vertices occur only in their epoch. A restored separator vertex
occurs throughout its incident epoch interval. -/
def epochBag (live : Fin H → Finset V) (first last : V → Fin H) (clamped : Finset V) (k : Fin H) :=
  live k ∪ clamped.filter fun v => first v ≤ k ∧ k ≤ last v

omit [Fintype V] in
theorem reset_epoch_path_decomposition (live : Fin H → Finset V) (epoch : V → Fin H)
    (first last : V → Fin H) (clamped : Finset V) (adj : V → V → Prop) (ℓ cap sep : ℕ)
    (hLive : ∀ v k, v ∈ live k ↔ v ∉ clamped ∧ epoch v = k)
    (interval : ∀ v ∈ clamped, first v ≤ last v)
    (causal : ∀ v w, adj v w → ∃ k,
      (if v ∈ clamped then first v ≤ k ∧ k ≤ last v else epoch v = k) ∧
      (if w ∈ clamped then first w ≤ k ∧ k ≤ last w else epoch w = k))
    (capacity : ∀ k, (live k).card ≤ ℓ*cap)
    (sepSize : ∀ k, (clamped.filter (fun v => first v ≤ k ∧ k ≤ last v)).card ≤ sep) :
    let bags := epochBag live first last clamped
    (∀ v, ∃ k, v ∈ bags k) ∧
    (∀ v w, adj v w → ∃ k, v ∈ bags k ∧ w ∈ bags k) ∧
    (∀ v i j k, i ≤ j → j ≤ k → v ∈ bags i → v ∈ bags k → v ∈ bags j) ∧
    ∀ k, (bags k).card ≤ ℓ*cap+sep := by
  dsimp only
  have mem (v k) : v ∈ epochBag live first last clamped k ↔
      if v ∈ clamped then first v ≤ k ∧ k ≤ last v else epoch v = k := by
    by_cases h : v ∈ clamped <;> simp [epochBag, hLive, h]
  refine ⟨?_, ?_, ?_, fun k => (Finset.card_union_le _ _).trans (Nat.add_le_add (capacity k) (sepSize k))⟩
  · intro v
    by_cases h : v ∈ clamped
    · exact ⟨first v, (mem _ _).mpr (by simp [h, interval v h])⟩
    · exact ⟨epoch v, (mem _ _).mpr (by simp [h])⟩
  · intro v w he
    obtain ⟨k, hv, hw⟩ := causal v w he
    exact ⟨k, (mem v k).mpr hv, (mem w k).mpr hw⟩
  · intro v i j k hij hjk hi hk
    rw [mem] at hi hk ⊢
    by_cases h : v ∈ clamped <;> simp [h] at hi hk ⊢
    · exact ⟨hi.1.trans hij, hjk.trans hk.2⟩
    · exact le_antisymm (hi ▸ hij) (hk ▸ hjk)

end EpochBags

/-! ### Root paths and shortest attachments -/

section RootPaths
variable {V : Type} [Fintype V] [SemilatticeInf V] [OrderBot V] [DecidableEq V] [DecidableLE V]

omit [DecidableEq V] [DecidableLE V] in
theorem tree_unique_parent (tree : TreeOrder V) (v : V) (hv : v ≠ ⊥) :
    ∃! p : V, p < v ∧ ∀ x, x < v → x ≤ p := by
  classical
  let A := Finset.univ.filter fun p : V => p < v
  have ha : A.Nonempty := ⟨⊥, by simp [A, bot_lt_iff_ne_bot.mpr hv]⟩
  obtain ⟨p, hp, deep⟩ := A.exists_max_image nodeDepth ha
  have hpv : p < v := (Finset.mem_filter.mp hp).2
  have greatest (x : V) (hx : x < v) : x ≤ p := by
    rcases tree x p v hx.le hpv.le with h|h
    · exact h
    · rcases h.eq_or_lt with he|hlt
      · exact he.ge
      · exact False.elim ((not_lt_of_ge (deep x (by simp [A,hx]))) (depth_lt hlt))
  exact ⟨p, ⟨hpv, greatest⟩, fun q hq => le_antisymm (greatest q hq.1) (hq.2 p hpv)⟩

def OnTreePath (x y z : V) := x ⊓ y ≤ z ∧ (z ≤ x ∨ z ≤ y)
def PathConvex (T : Finset V) := ∀ x ∈ T, ∀ y ∈ T, ∀ z, OnTreePath x y z → z ∈ T

omit [Fintype V] [OrderBot V] [DecidableEq V] [DecidableLE V] in
theorem region_path_convex {t : V} {T : Finset V} (h : Region t T) : PathConvex T := by
  intro x hx y hy z hz
  obtain ⟨htx,px⟩ := h.2 x hx
  obtain ⟨hty,py⟩ := h.2 y hy
  have htz := (le_inf htx hty).trans hz.1
  exact hz.2.elim (px z htz) (py z htz)

omit [OrderBot V] in
theorem shortest_attachment_minimal {u t : V} {T other : Finset V} (h : Region t T)
    (closed : PathConvex other) (includes : T ⊆ other) (hu : u ∈ other) :
    repairedRegion u t T ⊆ other := by
  unfold repairedRegion
  split
  next hle =>
    apply Finset.union_subset includes
    intro z hz
    obtain ⟨huz,hzt⟩ := (Finset.mem_filter.mp hz).2
    exact closed u hu t (includes h.1) z ⟨(inf_le_left.trans huz), Or.inr hzt⟩
  next => exact includes

omit [Fintype V] [OrderBot V] [DecidableEq V] [DecidableLE V] in
theorem region_unique_top {u v : V} {T : Finset V} (hu : Region u T) (hv : Region v T) : u = v :=
  le_antisymm ((hu.2 v hv.1).1) ((hv.2 u hu.1).1)

end RootPaths

section Surgery
variable {V I : Type} [Fintype V] [SemilatticeInf V] [OrderBot V] [DecidableEq V]
    [DecidableLE V] [Fintype I] [DecidableEq I]

def patched (S : Finset I) (top : I → V) (T : I → Finset V) (u : V) (i : I) :=
  if i ∈ S then repairedRegion u (top i) (T i) else T i

def treeBag (T : I → Finset V) (v : V) := Finset.univ.filter fun i => v ∈ T i

theorem steiner_surgery_rip (tree : TreeOrder V) (S : Finset I) (top : I → V)
    (T : I → Finset V) (hT : ∀ i, Region (top i) (T i)) :
    let H := steinerHull S T (fun i _ => ⟨_, (hT i).1⟩)
    S ⊆ treeBag (patched S top T H.1) H.1 ∧
      ∀ i, ∃ t, Region t (patched S top T H.1 i) := by
  dsimp only
  let ne := fun (i : I) (_ : i ∈ S) => (show (T i).Nonempty from ⟨_, (hT i).1⟩)
  obtain ⟨⟨hh, hits⟩, _⟩ := steinerHull_spec S T ne
  constructor
  · intro i hi
    exact Finset.mem_filter.mpr ⟨Finset.mem_univ _, by
      simpa [patched, hi] using (steiner_path_repair tree hh (hT i) (hits i hi)).1⟩
  · intro i
    by_cases hi : i ∈ S
    · exact ⟨_, by simpa [patched, hi] using (steiner_path_repair tree hh (hT i) (hits i hi)).2.1⟩
    · exact ⟨_, by simpa [patched, hi] using hT i⟩

theorem op1_steiner_surgery_zero_ancestor_growth (tree : TreeOrder V) (S : Finset I)
    (top : I → V) (T : I → Finset V) (hT : ∀ i, Region (top i) (T i)) :
    let H := steinerHull S T (fun i _ => ⟨_, (hT i).1⟩)
    ∀ w, (w < H.1 ∨ w ∉ H.2) → treeBag (patched S top T H.1) w = treeBag T w := by
  let ne := fun (i : I) (_ : i ∈ S) => (show (T i).Nonempty from ⟨_, (hT i).1⟩)
  let H := steinerHull S T ne
  obtain ⟨⟨hh, hits⟩, _⟩ := steinerHull_spec S T ne
  dsimp only
  intro w hw
  have hout : w ∉ H.2 := hw.elim (fun hlt hm => (not_le_of_gt hlt) ((hh.2 w hm).1)) id
  ext i
  simp only [treeBag, Finset.mem_filter, Finset.mem_univ, true_and]
  by_cases hi : i ∈ S
  · simp only [patched, ite_eq_left hi]
    constructor
    · intro hw'
      exact (Finset.mem_union.mp ((steiner_path_repair tree hh (hT i) (hits i hi)).2.2 hw')).resolve_right hout
    · intro hw'
      unfold repairedRegion
      split
      · exact Finset.mem_union_left _ hw'
      · exact hw'
  · simp [patched, hi]

omit [OrderBot V] in
theorem op1_steiner_surgery_cost_bound (S : Finset I) (top : I → V) (T : I → Finset V)
    (H : Finset V) (u : V) (d b cop : ℕ) (hd : 0 < d) (width : ∀ w, (treeBag T w).card ≤ b) :
    cop*((∑ w ∈ H, d^(treeBag (patched S top T u) w).card) +
      ∑ w ∈ @Finset.filter V (· < u) (Classical.decPred _) Finset.univ, d^(treeBag T w).card) ≤
      cop*(H.card * d^(b+S.card) + nodeDepth u * d^b) := by
  classical
  apply Nat.mul_le_mul_left
  apply Nat.add_le_add
  · calc
      _ ≤ ∑ _ ∈ H, d^(b+S.card) := by
        apply Finset.sum_le_sum
        intro w _
        apply Nat.pow_le_pow_right (by omega)
        have sub : treeBag (patched S top T u) w ⊆ treeBag T w ∪ S := by
          intro i hi
          by_cases hm : i ∈ S
          · exact Finset.mem_union_right _ hm
          · apply Finset.mem_union_left
            exact Finset.mem_filter.mpr ⟨Finset.mem_univ _, by
              simpa [patched, hm] using (Finset.mem_filter.mp hi).2⟩
        exact (Finset.card_le_card sub).trans ((Finset.card_union_le _ _).trans
          (Nat.add_le_add_right (width w) _))
      _ = _ := by simp
  · calc
      _ ≤ ∑ _ ∈ Finset.univ.filter (fun w : V => w < u), d^b :=
        Finset.sum_le_sum fun w _ => Nat.pow_le_pow_right (by omega) (width w)
      _ = _ := by simp [nodeDepth]

end Surgery

/-- On the path 0--1--2--3--4 only 2,3,4 are needed to join two singleton
occurrences. Nodes 0 and 1 retain their original bags. -/
theorem steiner_depth_four_example :
    let T (i : Bool) : Finset (Fin 5) := if i then {4} else {2}
    let top (i : Bool) : Fin 5 := if i then 4 else 2
    let H : Finset (Fin 5) := {2,3,4}
    HullCandidate Finset.univ T (2,H) ∧
    (∀ p : Fin 5 × Finset (Fin 5), HullCandidate Finset.univ T p → H ⊆ p.2) ∧
    (∀ i, Region (2 : Fin 5) (patched Finset.univ top T 2 i)) ∧
    Finset.univ ⊆ treeBag (patched Finset.univ top T 2) 2 ∧
    ∀ w < (2 : Fin 5), treeBag (patched Finset.univ top T 2) w = treeBag T w := by
  dsimp only
  refine ⟨?_, ?_, ?_, ?_, ?_⟩
  · unfold HullCandidate Region; decide
  · rintro ⟨u,T⟩ ⟨reg,hits⟩
    have member (j : Fin 5) (hj : ({j} ∩ T).Nonempty) : j ∈ T := by
      obtain ⟨v,hv⟩ := hj
      obtain ⟨he,ht⟩ := Finset.mem_inter.mp hv
      rwa [Finset.mem_singleton.mp he] at ht
    have h2 := member 2 (hits false (Finset.mem_univ _))
    have h4 := member 4 (hits true (Finset.mem_univ _))
    have h3 := (reg.2 4 h4).2 3 (((reg.2 2 h2).1).trans (by decide)) (by decide)
    intro j hj
    simp only [Finset.mem_insert, Finset.mem_singleton] at hj
    rcases hj with rfl|rfl|rfl <;> assumption
  · unfold Region; decide
  · decide
  · decide

/-! ## Physical comparison for balanced leases -/

def mergeDebt (a b : ℕ) : ℕ := plEntropyPot (a+b) - plEntropyPot a - plEntropyPot b

theorem effective_threshold_le (a b : ℕ) (hab : b ≤ a) (hbal : a ≤ 2*b) (hb : 0 < b)
    (C S c₀ c : ℚ) (hc₀ : 0 < c₀) (hc : 0 ≤ c) (hC : c₀*b ≤ C) :
    C+S+c*mergeDebt a b ≤ (1+4*c/c₀)*C+S := by
  have hd : (mergeDebt a b : ℚ) ≤ 4*b := by
    exact_mod_cast (show mergeDebt a b ≤ 4*b from
      (plEntropyPot_balanced_merge a b hab hbal hb).trans (Nat.sub_le _ _))
  have hbC : (b : ℚ) ≤ C/c₀ := (le_div_iff₀ hc₀).mpr (by linarith)
  calc
    _ ≤ C+S+c*(4*(C/c₀)) := by gcongr; linarith
    _ = _ := by ring

theorem effective_threshold_linear (a b : ℕ) (hab : b ≤ a) (hbal : a ≤ 2*b) (hb : 0 < b)
    (C S c₀ c α : ℚ) (hc₀ : 0 < c₀) (hc : 0 ≤ c) (hC : c₀*b ≤ C) (restore : S ≤ α*C) :
    C+S+c*mergeDebt a b ≤ (1+4*c/c₀+α)*C := by
  have h := effective_threshold_le a b hab hbal hb C S c₀ c hc₀ hc hC
  linarith

structure LeaseEpisode where
  large : ℕ
  small : ℕ
  merge : ℚ
  restore : ℚ
  rents : List ℚ

def LeaseEpisode.physical (e : LeaseEpisode) := e.merge + e.restore
def LeaseEpisode.threshold (e : LeaseEpisode) (c : ℚ) :=
  e.physical + c * mergeDebt e.large e.small

def LeaseEpisode.Valid (e : LeaseEpisode) (c₀ : ℚ) :=
  0 < e.small ∧ e.small ≤ e.large ∧ e.large ≤ 2*e.small ∧ c₀*e.small ≤ e.merge ∧
  0 ≤ e.restore ∧ ∀ r ∈ e.rents, 0 ≤ r

theorem op2_self_financing_balanced_merge_competitive (episodes : List LeaseEpisode)
    (c₀ c : ℚ) (hc₀ : 0 < c₀) (hc : 0 ≤ c) (hv : ∀ e ∈ episodes, e.Valid c₀) :
    (episodes.map (fun e => (leaseScan (e.threshold c) 0 e.rents).1)).sum ≤
      2*(1+4*c/c₀) * (episodes.map (fun e => min e.rents.sum e.physical)).sum := by
  let A := 1+4*c/c₀
  have hA : 1 ≤ A := le_add_of_nonneg_right (div_nonneg (by positivity) hc₀.le)
  induction episodes with
  | nil => simp
  | cons e es ih =>
    obtain ⟨hb, hab, hbal, hC, hS, hr⟩ := hv e (by simp)
    have hspos : (0 : ℚ) < e.small := by exact_mod_cast hb
    have hepos : 0 < e.physical := by
      unfold LeaseEpisode.physical
      linarith [mul_pos hc₀ hspos]
    have htpos : 0 < e.threshold c := add_pos_of_pos_of_nonneg hepos (mul_nonneg hc (Nat.cast_nonneg _))
    have bound := effective_threshold_le e.large e.small hab hbal hb e.merge e.restore c₀ c hc₀ hc hC
    have hT : e.threshold c ≤ A*e.physical := by
      unfold LeaseEpisode.threshold LeaseEpisode.physical

      change _ ≤ A*e.merge+e.restore at bound
      nlinarith only [bound, mul_nonneg (sub_nonneg.mpr hA) hS]
    have halg := (d5_preservice_rent_two_competitive _ _ htpos hr).1
    have hmin : min e.rents.sum (e.threshold c) ≤ A * min e.rents.sum e.physical := by
      rcases le_total e.rents.sum e.physical with h|h
      · rw [min_eq_left h]
        exact (min_le_left _ _).trans (le_mul_of_one_le_left (List.sum_nonneg hr) hA)
      · rw [min_eq_right h]
        exact (min_le_right _ _).trans hT
    have tail := ih fun q hq => hv q (by simp [hq])
    simp only [List.map_cons, List.sum_cons]
    change _ ≤ 2*A*(_+_)
    change _ ≤ 2*A*_ at tail
    linarith only [halg, hmin, tail, mul_add (2*A) (min e.rents.sum e.physical)
      ((es.map (fun q => min q.rents.sum q.physical)).sum)]

/-! ### A nested menu on a rooted path -/

/-- Round-trip price to a level is the sum of the traversed edge prices. -/
def pathPrice {L : ℕ} (edge : Fin L → ℚ) (depth : ℕ) :=
  ∑ j : Fin L, if j.val < depth then edge j else 0

def nestedComparator {L : ℕ} (edge : Fin L → ℚ) (rents : Fin L → List ℚ) (depth : ℕ) :=
  pathPrice edge depth + ∑ j : Fin L, if depth ≤ j.val then (rents j).sum else 0

private theorem price_positive {L : ℕ} (edge : Fin L → ℚ) (pos : ∀ j, 0 < edge j) (j : Fin L) :
    0 < pathPrice edge (j.val+1) := by
  apply Finset.sum_pos'
  · intro i _; split <;> first | exact (pos i).le | rfl
  · exact ⟨j, Finset.mem_univ _, by simpa using pos j⟩

def totalQuotes {L : ℕ} (rows : List (Fin L → ℚ)) (i : Fin L) := (rows.map (· i)).sum

/-- Once a level qualifies, the whole path to it is available. -/
def covered {L : ℕ} (edge : Fin L → ℚ) (rows : List (Fin L → ℚ)) (i : Fin L) :=
  ∃ j : Fin L, i ≤ j ∧ pathPrice edge (j.val+1) ≤ totalQuotes rows j

instance {L : ℕ} (edge : Fin L → ℚ) (rows : List (Fin L → ℚ)) (i : Fin L) :
    Decidable (covered edge rows i) := inferInstanceAs (Decidable
      (∃ j : Fin L, i ≤ j ∧ pathPrice edge (j.val+1) ≤ totalQuotes rows j))

def pathRent {L : ℕ} (edge : Fin L → ℚ) (i : Fin L) : List (Fin L → ℚ) → ℚ
  | [] => 0
  | row :: past => pathRent edge i past + if covered edge (row::past) i then 0 else row i

private theorem pathRent_bounds {L : ℕ} (edge : Fin L → ℚ) (pos : ∀ j, 0 < edge j)
    (i : Fin L) (rows : List (Fin L → ℚ)) (hr : ∀ row ∈ rows, ∀ j, 0 ≤ row j) :
    pathRent edge i rows ≤ totalQuotes rows i ∧ pathRent edge i rows < pathPrice edge (i.val+1) := by
  classical
  induction rows with
  | nil => exact ⟨le_rfl, price_positive edge pos i⟩
  | cons row past ih =>
    obtain ⟨hle,hlt⟩ := ih (fun p hp => hr p (by simp [hp]))
    have hz := hr row (by simp) i
    have total : totalQuotes (row::past) i = row i + totalQuotes past i := rfl
    by_cases hc : covered edge (row::past) i
    · rw [pathRent, ite_eq_left hc, add_zero, total]; exact ⟨by linarith,hlt⟩
    · have hno : totalQuotes (row::past) i < pathPrice edge (i.val+1) :=
        lt_of_not_ge fun he => hc ⟨i, le_rfl, he⟩
      rw [pathRent, ite_eq_right hc, total]
      rw [total] at hno
      constructor <;> linarith

/-- A nonnegative quote stream only extends the purchased prefix. -/
theorem covered_monotone {L : ℕ} (edge row : Fin L → ℚ) (past : List (Fin L → ℚ))
    (hr : ∀ j, 0 ≤ row j) (i : Fin L) (h : covered edge past i) : covered edge (row::past) i := by
  obtain ⟨j, hij, he⟩ := h
  refine ⟨j,hij,he.trans ?_⟩
  change _ ≤ row j + totalQuotes past j
  linarith [hr j]

def nestedPathCost {L : ℕ} (edge : Fin L → ℚ) (rows : List (Fin L → ℚ)) :=
  (∑ i, if covered edge rows i then edge i else 0) + ∑ i, pathRent edge i rows

private theorem paid_edges_le_paths {L : ℕ} (edge : Fin L → ℚ) (rows : List (Fin L → ℚ))
    (hedge : ∀ j, 0 < edge j) :
    (∑ i, if covered edge rows i then edge i else 0) ≤ ∑ j : Fin L,
      if pathPrice edge (j.val+1) ≤ totalQuotes rows j then pathPrice edge (j.val+1) else 0 := by
  let due (j : Fin L) := pathPrice edge (j.val+1) ≤ totalQuotes rows j
  let share (i j : Fin L) := if due j ∧ i ≤ j then edge i else 0
  have positive (i j : Fin L) : 0 ≤ share i j := by
    dsimp only [share]
    split <;> first | exact (hedge i).le | exact le_rfl
  have funding (i : Fin L) : (if covered edge rows i then edge i else 0) ≤ ∑ j, share i j := by
    split
    next yes =>
      obtain ⟨j,hij,hj⟩ := yes
      have h := Finset.single_le_sum (fun k _ => positive i k) (Finset.mem_univ j)
      have eq : share i j = edge i := ite_eq_left ⟨hj,hij⟩
      rw [← eq]
      exact h
    next => exact Finset.sum_nonneg fun j _ => positive i j
  calc
    _ ≤ ∑ i, ∑ j, share i j := Finset.sum_le_sum fun i _ => funding i
    _ = ∑ j, ∑ i, share i j := Finset.sum_comm
    _ = _ := by
      apply Finset.sum_congr rfl
      intro j _
      change (∑ i, share i j) = if due j then pathPrice edge (j.val+1) else 0
      by_cases h : due j
      · simp only [share, h, true_and, pathPrice, Nat.lt_succ_iff, ↓reduceIte]
        rfl
      · simp [h,share]

private theorem nested_level_comparator {L : ℕ} (edge : Fin L → ℚ) (rows : List (Fin L → ℚ))
    (hedge : ∀ j, 0 < edge j) (hr : ∀ row ∈ rows, ∀ j, 0 ≤ row j) (depth : ℕ) (j : Fin L) :
    min (totalQuotes rows j) (pathPrice edge (j.val+1)) ≤
      nestedComparator edge (fun i => rows.map (· i)) depth := by
  have quote_nn (i : Fin L) : 0 ≤ totalQuotes rows i := by
    apply List.sum_nonneg; intro r hr'
    obtain ⟨row, hm, rfl⟩ := List.mem_map.mp hr'
    exact hr row hm i
  let residual (i : Fin L) := if depth ≤ i.val then totalQuotes rows i else 0
  have hres (i : Fin L) : 0 ≤ residual i := by
    dsimp only [residual]; split <;> first | exact quote_nn _ | exact le_rfl
  change _ ≤ pathPrice edge depth + ∑ i, residual i
  by_cases h : j.val < depth
  · apply (min_le_right _ _).trans
    apply le_add_of_le_of_nonneg _ (Finset.sum_nonneg fun i _ => hres i)
    apply Finset.sum_le_sum
    intro i _
    split_ifs <;> first | exact le_rfl | omega | exact (hedge i).le
  · apply (min_le_left _ _).trans
    have hm := Finset.single_le_sum (s := Finset.univ) (fun i _ => hres i) (Finset.mem_univ j)
    have eq : residual j = totalQuotes rows j := ite_eq_left (Nat.le_of_not_gt h)
    rw [eq] at hm
    have nonneg : 0 ≤ pathPrice edge depth := Finset.sum_nonneg fun i _ => by
      split <;> first | exact (hedge i).le | exact le_rfl
    exact hm.trans (le_add_of_nonneg_left nonneg)

/-- The price of each edge is the round trip. Earlier purchases cover all
shallower levels, and the rent test observes the current row before service. -/
theorem op2_nested_menu_depth_competitive {L : ℕ} (edge : Fin L → ℚ)
    (rows : List (Fin L → ℚ)) (hedge : ∀ j, 0 < edge j)
    (hr : ∀ row ∈ rows, ∀ j, 0 ≤ row j) (depth : ℕ) :
    nestedPathCost edge rows ≤ 2*(L : ℚ)*nestedComparator edge (fun i => rows.map (· i)) depth := by
  let price (j : Fin L) := pathPrice edge (j.val+1)
  let opt := nestedComparator edge (fun i => rows.map (· i)) depth
  let fee (j : Fin L) := if price j ≤ totalQuotes rows j then price j else 0
  calc
    (∑ i, if covered edge rows i then edge i else 0) + (∑ i, pathRent edge i rows) ≤
        (∑ j, fee j) + ∑ j, pathRent edge j rows :=
      add_le_add (paid_edges_le_paths edge rows hedge) (le_refl (∑ j, pathRent edge j rows))
    _ = ∑ j, (fee j + pathRent edge j rows) := Finset.sum_add_distrib.symm
    _ ≤ ∑ _j : Fin L, 2*opt := by
      apply Finset.sum_le_sum
      intro j _
      obtain ⟨hle,hlt⟩ := pathRent_bounds edge hedge j rows hr
      have hb : min (totalQuotes rows j) (price j) ≤ opt := nested_level_comparator edge rows hedge hr depth j
      change _ < price j at hlt
      dsimp only [fee]
      split
      next h => rw [min_eq_right h] at hb; linarith only [hb,hlt]
      next h =>
        rw [min_eq_left (le_of_not_ge h)] at hb
        have nn : 0 ≤ totalQuotes rows j := by
          apply List.sum_nonneg; intro r hm
          obtain ⟨row, hrow, rfl⟩ := List.mem_map.mp hm
          exact hr row hrow j
        linarith only [hle,hb,nn]
    _ = _ := by simp [opt]; ring

/-- Crossings of one tree edge, including a mandatory return to the root. -/
def edgeCrossings (inside : Bool) : List Bool → ℕ
  | [] => if inside then 1 else 0
  | b::bs => (if inside = b then 0 else 1) + edgeCrossings b bs

private theorem crossings_pay_return (bs : List Bool) :
    1 ≤ edgeCrossings true bs ∧ (true ∈ bs → 2 ≤ edgeCrossings false bs) := by
  induction bs with
  | nil => simp [edgeCrossings]
  | cons b bs ih =>
    cases b with
    | false =>
      constructor
      · change 1 ≤ 1 + edgeCrossings false bs; omega
      · intro hm
        simpa [edgeCrossings] using ih.2 (by simpa using hm)
    | true =>
      constructor
      · simpa [edgeCrossings] using ih.1
      · intro _; change 2 ≤ 1 + edgeCrossings true bs; omega

def peakDepth {L : ℕ} : List ((Fin L → ℚ) × ℕ) → ℕ
  | [] => 0
  | r::rs => max r.2 (peakDepth rs)

private theorem lt_peak_iff {L : ℕ} (i : ℕ) (rs : List ((Fin L → ℚ) × ℕ)) :
    i < peakDepth rs ↔ ∃ r ∈ rs, i < r.2 := by
  induction rs with
  | nil => simp [peakDepth]
  | cons r rs ih => simp [peakDepth, lt_max_iff, ih]

def offlinePathCost {L : ℕ} (edge : Fin L → ℚ) (rs : List ((Fin L → ℚ) × ℕ)) :=
  (∑ i, edge i/2 * edgeCrossings false (rs.map (fun r => decide (i.val < r.2)))) +
    ∑ i : Fin L, (rs.map fun r => if r.2 ≤ i.val then r.1 i else 0).sum

/-- Compare to any moving, clairvoyant root-to-root schedule. Replacing it by
its deepest visited representation can only save service and travel. -/
theorem nested_path_competes_with_moving_optimum {L : ℕ} (edge : Fin L → ℚ)
    (rs : List ((Fin L → ℚ) × ℕ)) (hedge : ∀ i, 0 < edge i)
    (hr : ∀ r ∈ rs, ∀ i, 0 ≤ r.1 i) :
    nestedPathCost edge (rs.map Prod.fst) ≤ 2*(L : ℚ)*offlinePathCost edge rs := by
  let rows := rs.map Prod.fst
  have nn : ∀ q ∈ rows, ∀ i, 0 ≤ q i := by
    intro q hq
    obtain ⟨r,hm,rfl⟩ := List.mem_map.mp hq
    exact hr r hm
  apply (op2_nested_menu_depth_competitive edge rows hedge nn (peakDepth rs)).trans
  apply mul_le_mul_of_nonneg_left _ (by positivity)
  apply add_le_add
  · apply Finset.sum_le_sum
    intro i _
    by_cases hi : i.val < peakDepth rs
    · rw [ite_eq_left hi]
      obtain ⟨r,hm,hri⟩ := (lt_peak_iff _ _).mp hi
      have visit : true ∈ rs.map (fun r => decide (i.val < r.2)) :=
        List.mem_map.mpr ⟨r,hm,by simp [hri]⟩
      have hc : (2 : ℚ) ≤ edgeCrossings false (rs.map (fun r => decide (i.val < r.2))) := by
        exact_mod_cast (crossings_pay_return _).2 visit
      nlinarith [mul_nonneg (hedge i).le (sub_nonneg.mpr hc)]
    · rw [ite_eq_right hi]
      exact mul_nonneg (by linarith [hedge i]) (Nat.cast_nonneg _)
  · apply Finset.sum_le_sum
    intro i _
    split
    next h =>
      simp only [rows, List.map_map, Function.comp_def]
      apply le_of_eq
      congr 1
      apply List.map_congr_left
      intro r hm
      have hle : r.2 ≤ i.val := by
        by_contra! hlt
        exact (not_lt_of_ge h) ((lt_peak_iff _ _).mpr ⟨r,hm,hlt⟩)
      simp [hle]
    next =>
      apply List.sum_nonneg
      intro v hv
      obtain ⟨r,hm,rfl⟩ := List.mem_map.mp hv
      split <;> first | exact hr r hm i | rfl

theorem binary_menu_depth_separation (L : ℕ) (h : 3 ≤ L) :
    2*L+1 < 2*(2^L-1)-1 := by
  induction L, h using Nat.le_induction with
  | base => decide
  | succ n hn ih => rw [pow_succ]; omega

/-! ## Targeted lower-grid refinement -/

theorem targeted_grid_jump_eliminates_branch
    (B η : Rat) (m n' : Nat) (c : Fin m → Rat)
    (hB : 0 < B) (hη : 0 < η) (hm : 0 < m)
    (hsum : (∑ t, c t) = B + η)
    (hn' : (n' : Rat) ≥ (m : Rat) * B / η) :
    (∑ t, Int.floor (c t / (B / (n' : Rat)))) > (n' : Int) := by
  have hm' : (0 : ℚ) < m := by exact_mod_cast hm
  have hn : (0 : ℚ) < n' := lt_of_lt_of_le (div_pos (mul_pos hm' hB) hη) hn'
  have : Nonempty (Fin m) := ⟨⟨0, hm⟩⟩
  let u := fun t => c t / (B / (n' : ℚ))
  have hf : ∑ t, u t < ∑ t, ((⌊u t⌋ : ℚ) + 1) :=
    Finset.sum_lt_sum_of_nonempty Finset.univ_nonempty (fun t _ => Int.lt_floor_add_one _)
  have hv : (∑ t, u t) = (B + η) * n' / B := by
    simp only [u, div_div_eq_mul_div, ← Finset.sum_div, ← Finset.sum_mul, hsum]
  have hbnd : (n' : ℚ) + m ≤ (B+η)*n'/B := by
    apply (le_div_iff₀ hB).mpr
    have ht := (div_le_iff₀ hη).mp hn'
    linarith only [ht]
  rw [hv, Finset.sum_add_distrib] at hf
  simp only [Finset.sum_const, Finset.card_univ, Fintype.card_fin, nsmul_eq_mul, mul_one] at hf
  have h : (n' : ℚ) < ∑ t, (⌊u t⌋ : ℚ) := by linarith
  exact_mod_cast h

theorem targeted_grid_ceiling (B η : ℚ) (m : ℕ) (c : Fin m → ℚ)
    (hB : 0 < B) (hη : 0 < η) (hm : 0 < m) (hs : ∑ t, c t = B+η) :
    let n := ⌈(m : ℚ)*B/η⌉₊
    (m : ℚ)*B/η ≤ n ∧ (n : ℤ) < ∑ t, ⌊c t / (B/(n : ℚ))⌋ := by
  exact ⟨Nat.le_ceil _, targeted_grid_jump_eliminates_branch B η m _ c hB hη hm hs (Nat.le_ceil _)⟩

theorem c91_dyadic_doubling_sneaks_targeted_jump_eliminates :
    (∀ n ∈ ({1,2,3,4,5} : Finset ℕ), ⌊(7/4 : ℚ) / ((3/2 : ℚ) / n)⌋ ≤ (n : ℤ)) ∧
    ⌈1 * (3/2 : ℚ) / (1/4)⌉₊ = 6 ∧ ⌊(7/4 : ℚ) / ((3/2 : ℚ) / 6)⌋ = 7 := by
  constructor
  · intro n hn
    fin_cases hn <;> norm_num
  · norm_num

/-! ### Restricted policy subgraph: replay and exact budget witnesses -/

section Lift
variable {P Y : Type} [Fintype Y]

theorem op4_zero_slack_freezes_grid_worker (value : P → ℚ) (lower exact : P → Prop)
    (L : ℚ) (π : P) (relax : ∀ p, exact p → lower p) (lb : ∀ p, lower p → L ≤ value p)
    (achieves : value π = L) (feasible : exact π) : IsLeast (value '' {p | exact p}) L := by
  refine ⟨⟨π, feasible, achieves⟩, ?_⟩
  rintro _ ⟨p, hp, rfl⟩
  exact lb p (relax p hp)

def optimalSubgraph (policies : Finset P) (value : P → ℚ) (L : ℚ) :=
  policies.filter fun p => value p ≤ L

def badLeaves (G : Finset P) (B : ℚ) (resource : P → Y → ℚ) (matchesReplay : P → Y → Bool) :=
  (G ×ˢ Finset.univ).filter fun py => B < resource py.1 py.2 ∨ matchesReplay py.1 py.2 = false

theorem op4_optimal_subgraph_duality (policies : Finset P) (value : P → ℚ) (L B : ℚ)
    (cost : P → Y → ℚ) (replay : P → Y → Bool) :
    let G := optimalSubgraph policies value L
    (∃ p ∈ G, ∀ y, cost p y ≤ B ∧ replay p y = true) ↔
      ¬ (∀ p ∈ G, ∃ y, (p,y) ∈ badLeaves G B cost replay) := by
  classical
  simp [badLeaves, not_forall, not_exists]
  aesop

/-- Persist earlier exclusions on a nonnested jump; a failed concrete replay deletes
its cell. The maximum of all required denominators repairs every overshoot. -/
theorem op4_cutset_repair_strict_lower_lift (policies : Finset P) (value : P → ℚ)
    (L B : ℚ) (m n : ℕ) (hB : 0 < B) (hm : 0 < m) (c : P → Y → Fin m → ℚ)
    (replay : P → Y → Bool)
    (cut : ∀ p ∈ optimalSubgraph policies value L, ∃ y,
      (p,y) ∈ badLeaves (optimalSubgraph policies value L) B (fun p y => ∑ t, c p y t) replay)
    (hn : ∀ p ∈ optimalSubgraph policies value L, ∀ y, B < ∑ t, c p y t →
      (m : ℚ)*B/((∑ t, c p y t)-B) ≤ n)
    (p : P) (hp : p ∈ policies) (retained : ∀ y, replay p y = true ∧
      ∑ t, ⌊c p y t / (B/(n : ℚ))⌋ ≤ (n : ℤ)) : L < value p := by
  by_contra! hlo
  have hG : p ∈ optimalSubgraph policies value L := Finset.mem_filter.mpr ⟨hp,hlo⟩
  obtain ⟨y, hy⟩ := cut p hG
  obtain hc|hr := (Finset.mem_filter.mp hy).2
  · have h := targeted_grid_jump_eliminates_branch B ((∑ t, c p y t)-B) m n (c p y) hB
      (sub_pos.mpr hc) hm (by ring) (hn p hG y hc)
    exact (not_lt_of_ge (retained y).2) h
  · exact Bool.noConfusion ((retained y).1.symm.trans hr)

end Lift

theorem exact_grid_relaxation (B : ℚ) (hB : 0 < B) (n : ℕ) (hn : 0 < n)
    {m : ℕ} (c : Fin m → ℚ) (h : ∑ t, c t ≤ B) : ∑ t, ⌊c t / (B / n)⌋ ≤ (n : ℤ) := by
  have hn' : 0 < (n : ℚ) := by exact_mod_cast hn
  have le : (∑ t, (⌊c t / (B/n)⌋ : ℚ)) ≤ ∑ t, c t / (B/n) :=
    Finset.sum_le_sum fun t _ => Int.floor_le _
  rw [← Finset.sum_div] at le
  have hs : (∑ t, c t) / (B/n) ≤ n := by
    apply (div_le_iff₀ (div_pos hB hn')).mpr
    convert h using 1; field_simp
  exact_mod_cast le.trans hs

/-- The true and lower-grid optima coincide when the actual winning policy
passes all branch budgets, including budgets on an empty outcome type. -/
theorem decoded_grid_winner_exact {P Y : Type} {m n : ℕ} (B : ℚ) (hb : 0 < B) (hn : 0 < n)
    (c : P → Y → Fin m → ℚ) (value : P → ℚ) (π : P)
    (optimal : ∀ p, (∀ y, ∑ t, ⌊c p y t / (B/n)⌋ ≤ (n : ℤ)) → value π ≤ value p)
    (passes : ∀ y, ∑ t, c π y t ≤ B) :
    IsLeast (value '' {p | ∀ y, ∑ t, c p y t ≤ B}) (value π) :=
  op4_zero_slack_freezes_grid_worker value _ _ _ π
    (fun p (hp : ∀ y, ∑ t, c p y t ≤ B) y => exact_grid_relaxation B hb n hn (c p y) (hp y))
    optimal rfl passes

/-- A single shared denominator repairs every certified overshoot. Ceilings
of branches with nonpositive slack are irrelevant to this maximum. -/
def cutDenominator {P Y : Type} [Fintype Y] [DecidableEq P] [DecidableEq Y]
    (G : Finset P) (B : ℚ) (m : ℕ) (c : P → Y → Fin m → ℚ) : ℕ :=
  (G ×ˢ Finset.univ).sup fun py => ⌈(m : ℚ)*B/((∑ t, c py.1 py.2 t)-B)⌉₊

theorem cutset_next_optimum {P Y : Type} [Fintype Y] [DecidableEq P] [DecidableEq Y]
    (policies : Finset P) (value : P → ℚ) (L B : ℚ) (m : ℕ) (hB : 0 < B) (hm : 0 < m)
    (c : P → Y → Fin m → ℚ) (replay : P → Y → Bool)
    (cut : ∀ p ∈ optimalSubgraph policies value L, ∃ y,
      (p,y) ∈ badLeaves (optimalSubgraph policies value L) B (fun p y => ∑ t, c p y t) replay) :
    let n := max 1 (cutDenominator (optimalSubgraph policies value L) B m c)
    let next := policies.filter fun p => ∀ y, replay p y = true ∧ ∑ t, ⌊c p y t / (B/n)⌋ ≤ (n : ℤ)
    ∀ hn : next.Nonempty, L < next.inf' hn value := by
  classical
  dsimp only
  let G := optimalSubgraph policies value L
  let n := max 1 (cutDenominator G B m c)
  have bound (p : P) (hp : p ∈ G) (y : Y) : (m : ℚ)*B/((∑ t, c p y t)-B) ≤ n := by
    let q (py : P × Y) := ⌈(m : ℚ)*B/((∑ t, c py.1 py.2 t)-B)⌉₊
    have mem : (p,y) ∈ G ×ˢ (Finset.univ : Finset Y) := Finset.mem_product.mpr ⟨hp, Finset.mem_univ _⟩
    have boundNat : q (p,y) ≤ n := (Finset.le_sup (f := q) mem).trans (le_max_right _ _)
    exact (Nat.le_ceil _).trans (Nat.cast_le.mpr boundNat)
  intro hn
  obtain ⟨p,hp,he⟩ := Finset.exists_mem_eq_inf' hn value
  rw [he]
  obtain ⟨hp, hr⟩ := Finset.mem_filter.mp hp
  exact op4_cutset_repair_strict_lower_lift policies value L B m n hB hm c replay cut
    (fun p hp y _ => bound p hp y) p hp hr

/-- Every mismatched target gets its own distinguishable part of its old cell. -/
def splitCell {X C : Type} [DecidableEq X] (cell : X → C) (targets : Finset X) (x : X) :=
  (cell x, targets.filter (· = x))

theorem split_cell_distinguishes {X C : Type} [DecidableEq X] (cell : X → C) (cut : Finset X)
    {u v : X} (hv : v ∈ cut) (eq : splitCell cell cut u = splitCell cell cut v) : u = v := by
  have h := congrArg Prod.snd eq
  have hmem : v ∈ (splitCell cell cut u).2 := h ▸ Finset.mem_filter.mpr ⟨hv,rfl⟩
  exact (Finset.mem_filter.mp hmem).2.symm

theorem cutset_grid_and_cell_split {P Y X C : Type} [Fintype Y] [DecidableEq P]
    [DecidableEq Y] [DecidableEq X] (policies : Finset P) (value : P → ℚ) (L B : ℚ)
    (m : ℕ) (hB : 0 < B) (hm : 0 < m) (cost : P → Y → Fin m → ℚ)
    (cell : X → C) (actual target : P → Y → X)
    (fails : ∀ p ∈ optimalSubgraph policies value L, ∃ y,
      B < (∑ t, cost p y t) ∨ actual p y ≠ target p y) :
    let G := optimalSubgraph policies value L
    let n := max 1 (cutDenominator G B m cost)
    let cut := ((G ×ˢ Finset.univ).filter (fun py => actual py.1 py.2 ≠ target py.1 py.2)).image
      (fun py => target py.1 py.2)
    ∀ p ∈ policies, (∀ y, splitCell cell cut (actual p y) = splitCell cell cut (target p y)) →
      (∀ y, ∑ t, ⌊cost p y t / (B/n)⌋ ≤ (n : ℤ)) → L < value p := by
  classical
  dsimp only
  intro p hp hmatches grid
  by_contra! low
  have member : p ∈ optimalSubgraph policies value L := Finset.mem_filter.mpr ⟨hp,low⟩
  obtain ⟨y, h|h⟩ := fails p member
  · let q (py : P × Y) := ⌈(m : ℚ)*B/((∑ t, cost py.1 py.2 t)-B)⌉₊
    have mem : (p,y) ∈ optimalSubgraph policies value L ×ˢ (Finset.univ : Finset Y) :=
      Finset.mem_product.mpr ⟨member, Finset.mem_univ _⟩
    have hn : q (p,y) ≤ max 1 (cutDenominator (optimalSubgraph policies value L) B m cost) :=
      (Finset.le_sup (f := q) mem).trans (le_max_right _ _)
    exact (grid y).not_gt (targeted_grid_jump_eliminates_branch B _ m _ (cost p y) hB
      (sub_pos.mpr h) hm (by ring) ((Nat.le_ceil _).trans (Nat.cast_le.mpr hn)))
  · apply h
    apply split_cell_distinguishes cell _ _ (hmatches y)
    exact Finset.mem_image.mpr ⟨(p,y), Finset.mem_filter.mpr
      ⟨Finset.mem_product.mpr ⟨member,Finset.mem_univ _⟩,h⟩,rfl⟩

/-- A replayed concrete witness attains both lower bounds. Concrete policies
may have distinct identities and values, and must project to a feasible
abstract policy with no larger objective. -/
theorem successful_lift_zero_gaps {P K : Type} (value : P → ℚ) (physical : K → ℚ)
    (exact : P → Prop) (feasible : K → Prop) (project : K → P) (L : ℚ)
    (abstractLower : ∀ p, exact p → L ≤ value p)
    (projects : ∀ k, feasible k → exact (project k) ∧ value (project k) ≤ physical k)
    (k : K) (hk : feasible k) (attains : physical k ≤ L) :
    IsLeast (value '' {p | exact p}) L ∧ IsLeast (physical '' {j | feasible j}) L := by
  have lo (j : K) (hj : feasible j) := (abstractLower (project j) (projects j hj).1).trans (projects j hj).2
  have ea := le_antisymm ((projects k hk).2.trans attains) (abstractLower _ (projects k hk).1)
  constructor
  · exact ⟨⟨project k,(projects k hk).1,ea⟩, fun _ ⟨p,hp,he⟩ => he ▸ abstractLower p hp⟩
  · exact ⟨⟨k,hk,le_antisymm attains (lo k hk)⟩, fun _ ⟨j,hj,he⟩ => he ▸ lo j hj⟩

inductive LiftGame (A Y : Type) where
  | leaf (trueUse : ℚ) (matchesReplay : Bool)
  | choose (next : A → LiftGame A Y)
  | observe (next : Y → LiftGame A Y)

def CanLift {A Y : Type} (B : ℚ) : LiftGame A Y → Prop
  | .leaf c ok => c ≤ B ∧ ok = true
  | .choose next => ∃ a, CanLift B (next a)
  | .observe next => ∀ y, CanLift B (next y)

inductive FailureCut {A Y : Type} (B : ℚ) : LiftGame A Y → Prop
  | overshoot {c ok} : B < c → FailureCut B (.leaf c ok)
  | mismatch {c} : FailureCut B (.leaf c false)
  | allChoices {next} : (∀ a, FailureCut B (next a)) → FailureCut B (.choose next)
  | outcome {next} (y : Y) : FailureCut B (next y) → FailureCut B (.observe next)

theorem finite_lifting_game_determinacy {A Y : Type} (B : ℚ) (g : LiftGame A Y) :
    ¬ CanLift B g ↔ FailureCut B g := by
  classical
  induction g with
  | leaf c ok =>
    constructor
    · intro h
      by_cases hc : B < c
      · exact .overshoot hc
      · cases ok
        · exact .mismatch
        · exact False.elim (h ⟨le_of_not_gt hc,rfl⟩)
    · intro cut h
      cases cut with
      | overshoot hc => exact hc.not_ge h.1
      | mismatch => exact Bool.noConfusion h.2
  | choose next ih =>
    change (¬ ∃ a, CanLift B (next a)) ↔ _
    simp only [not_exists]
    exact ⟨fun h => .allChoices (fun a => (ih a).mp (h a)),
      fun cut => by cases cut with | allChoices h => exact fun a => (ih a).mpr (h a)⟩
  | observe next ih =>
    change (¬ ∀ y, CanLift B (next y)) ↔ _
    simp only [not_forall]
    constructor
    · rintro ⟨y,h⟩; exact .outcome y ((ih y).mp h)
    · intro cut; cases cut with | outcome y h => exact ⟨y,(ih y).mpr h⟩

theorem restricted_game_cutset {P A Y : Type} (G : Finset P) (g : P → LiftGame A Y) (B : ℚ) :
    (¬ ∃ p ∈ G, CanLift B (g p)) ↔ ∀ p ∈ G, FailureCut B (g p) := by
  simp [finite_lifting_game_determinacy]

/-- Replay a complete contingent policy from the planner's retained table.
The opponent selects an actual outcome of that policy before the leaf check. -/
def optimalReplayGame {P Y : Type} (policies : Finset P) (value : P → ℚ) (L : ℚ)
    (cost : P → Y → ℚ) (replay : P → Y → Bool) :
    LiftGame {p // p ∈ optimalSubgraph policies value L} Y :=
  .choose fun p => .observe fun y => .leaf (cost p.val y) (replay p.val y)

private theorem replay_game_winning {P Y : Type} (policies : Finset P) (value : P → ℚ) (L B : ℚ)
    (cost : P → Y → ℚ) (replay : P → Y → Bool) :
    CanLift B (optimalReplayGame policies value L cost replay) ↔
    ∃ p ∈ optimalSubgraph policies value L, ∀ y, cost p y ≤ B ∧ replay p y = true := by
  change (∃ p : {p // p ∈ optimalSubgraph policies value L}, ∀ y, _) ↔ _
  exact ⟨fun ⟨p,ok⟩ => ⟨p.val,p.property,ok⟩, fun ⟨p,hp,ok⟩ => ⟨⟨p,hp⟩,ok⟩⟩

/-- The concrete roster consists of policies whose every branch replays and
fits. Successful replay preserves the planner objective. A winning strategy
attains both the lower optimum and the concrete optimum at the same value. -/
theorem optimal_replay_game_concrete_lift {P Y : Type} (policies : Finset P)
    (value physical : P → ℚ) (L B : ℚ) (cost : P → Y → ℚ) (replay : P → Y → Bool)
    (lower : ∀ p ∈ policies, L ≤ value p)
    (faithful : ∀ p ∈ policies, (∀ y, cost p y ≤ B ∧ replay p y = true) → physical p = value p) :
    let concrete := {p | p ∈ policies ∧ ∀ y, cost p y ≤ B ∧ replay p y = true}
    let win := CanLift B (optimalReplayGame policies value L cost replay)
    (win ↔ ∃ p ∈ concrete, physical p ≤ L) ∧
    (win → IsLeast (value '' (policies : Set P)) L ∧ IsLeast (physical '' concrete) L) := by
  dsimp only
  rw [replay_game_winning]
  constructor
  · constructor
    · rintro ⟨p,hp,ok⟩
      obtain ⟨mem,small⟩ := Finset.mem_filter.mp hp
      exact ⟨p,⟨mem,ok⟩,(faithful p mem ok).le.trans small⟩
    · rintro ⟨p,⟨mem,ok⟩,small⟩
      exact ⟨p,Finset.mem_filter.mpr ⟨mem,(faithful p mem ok).ge.trans small⟩,ok⟩
  · rintro ⟨p,hp,ok⟩
    obtain ⟨mem,small⟩ := Finset.mem_filter.mp hp
    have eq := le_antisymm small (lower p mem)
    exact ⟨⟨⟨p,mem,eq⟩,fun _ ⟨j,hj,e⟩ => e ▸ lower j hj⟩,
      ⟨⟨p,⟨mem,ok⟩,(faithful p mem ok).trans eq⟩,fun _ ⟨j,⟨hj,passes⟩,e⟩ =>
        e ▸ (lower j hj).trans (faithful j hj passes).ge⟩⟩

/-- An environment strategy gives a cut of actual losing leaves hitting every
retained controller choice. The shared repair either empties the next roster
or puts its minimum strictly above the old lower value. -/
theorem optimal_replay_game_cutset_repair {P Y : Type} [Fintype Y] [DecidableEq P] [DecidableEq Y]
    (policies : Finset P) (value : P → ℚ) (L B : ℚ) (m : ℕ) (hB : 0 < B) (hm : 0 < m)
    (c : P → Y → Fin m → ℚ) (replay : P → Y → Bool) :
    let G := optimalSubgraph policies value L
    let cost := fun p y => ∑ t, c p y t
    let n := max 1 (cutDenominator G B m c)
    let next := policies.filter fun p => ∀ y, replay p y = true ∧ ∑ t, ⌊c p y t / (B/n)⌋ ≤ (n : ℤ)
    FailureCut B (optimalReplayGame policies value L cost replay) ↔
      ∃ cut ⊆ badLeaves G B cost replay, (∀ p ∈ G, ∃ y, (p,y) ∈ cut) ∧
        ∀ hn : next.Nonempty, L < next.inf' hn value := by
  classical
  dsimp only
  have dual := op4_optimal_subgraph_duality policies value L B (fun p y => ∑ t, c p y t) replay
  dsimp only at dual
  rw [← finite_lifting_game_determinacy, replay_game_winning, dual, not_not]
  constructor
  · intro hits
    exact ⟨_,Finset.Subset.refl _,hits,cutset_next_optimum policies value L B m hB hm c replay hits⟩
  · rintro ⟨cut,sub,hits,_⟩ p hp
    obtain ⟨y,hy⟩ := hits p hp
    exact ⟨y,sub hy⟩

/-! ## Common-birth evidence registers -/

section Registers
variable {G : Type} [DecidableEq G] {E : ℕ}

def PairwiseEliminated (A : Finset G) (ep : G → Fin E) (c d : G → ℤ)
    (snap : G → Fin E → ℤ) (h : G) := ∃ g ∈ A,
  d g ≤ (c g - snap g (max (ep g) (ep h))) - (c h - snap h (max (ep g) (ep h)))

def bucketMax (A : Finset G) (score : G → ℤ) : WithBot ℤ :=
  A.sup fun g => (score g : WithBot ℤ)

private theorem bucket_witness (A : Finset G) (score : G → ℤ) (k : ℤ) :
    (k : WithBot ℤ) ≤ bucketMax A score ↔ ∃ g ∈ A, k ≤ score g := by
  induction A using Finset.induction_on with
  | empty => simp [bucketMax]
  | insert g A hg ih =>
    simp only [bucketMax, Finset.sup_insert, le_sup_iff, WithBot.coe_le_coe] at ih ⊢
    simp [ih]

def laterBucket (A : Finset G) (ep : G → Fin E) (c d : G → ℤ) (snap : G → Fin E → ℤ) (r : Fin E) :=
  bucketMax (A.filter fun g => ep g = r) (fun g => c g - snap g r - d g)

def earlierBucket (A : Finset G) (ep : G → Fin E) (c d : G → ℤ) (snap : G → Fin E → ℤ) (r : Fin E) :=
  bucketMax (A.filter fun g => ep g < r) (fun g => c g - snap g r - d g)

def BucketEliminated (A : Finset G) (ep : G → Fin E) (c d : G → ℤ)
    (snap : G → Fin E → ℤ) (h : G) :=
  ((c h : WithBot ℤ) ≤ earlierBucket A ep c d snap (ep h)) ∨
    ∃ r, ep h ≤ r ∧ ((c h - snap h r : ℤ) : WithBot ℤ) ≤ laterBucket A ep c d snap r

theorem op3_bidirectional_epoch_register_iff (A : Finset G) (ep : G → Fin E)
    (c d : G → ℤ) (snap : G → Fin E → ℤ) (birth : ∀ g, snap g (ep g) = 0) (h : G) :
    PairwiseEliminated A ep c d snap h ↔ BucketEliminated A ep c d snap h := by
  simp only [PairwiseEliminated, BucketEliminated, earlierBucket, laterBucket, bucket_witness, Finset.mem_filter]
  constructor
  · rintro ⟨g,hg,he⟩
    rcases lt_or_ge (ep g) (ep h) with hl|hl
    · rw [max_eq_right hl.le, birth] at he
      exact Or.inl ⟨g, ⟨hg,hl⟩, by omega⟩
    · rw [max_eq_left hl] at he
      exact Or.inr ⟨ep g,hl,g,⟨hg,rfl⟩,by omega⟩
  · rintro (⟨g,⟨hg,hl⟩,he⟩ | ⟨r,hl,g,⟨hg,rfl⟩,he⟩)
    · refine ⟨g,hg,?_⟩
      rw [max_eq_right hl.le,birth]; omega
    · refine ⟨g,hg,?_⟩
      rw [max_eq_left hl]; omega

omit [DecidableEq G] in
/-- A snapshot is stored once per candidate and epoch. The old-candidate
reductions and the later-bucket comparisons each visit at most one such table. -/
theorem epoch_register_primitive_counts (all live : Finset G) (ep : G → Fin E) :
    (all ×ˢ (Finset.univ : Finset (Fin E))).card = all.card * E ∧
    live.card + ((live ×ˢ Finset.univ).filter (fun p => ep p.1 < p.2)).card +
      ((live ×ˢ Finset.univ).filter (fun p => ep p.1 ≤ p.2)).card ≤
      live.card + 2*live.card*E := by
  constructor
  · simp
  · have h₁ := Finset.card_filter_le (live ×ˢ Finset.univ) (fun p : G × Fin E => ep p.1 < p.2)
    have h₂ := Finset.card_filter_le (live ×ˢ Finset.univ) (fun p : G × Fin E => ep p.1 ≤ p.2)
    simp only [Finset.card_product, Finset.card_univ, Fintype.card_fin] at h₁ h₂
    linarith

/-- Both reductions are shared by the whole roster at a given epoch. -/
def epochVictims (A : Finset G) (ep : G → Fin E) (c d : G → ℤ) (snap : G → Fin E → ℤ)
    (r : Fin E) : Finset G :=
  let old := earlierBucket A ep c d snap r
  let fresh := laterBucket A ep c d snap r
  A.filter fun h => (ep h = r ∧ (c h : WithBot ℤ) ≤ old) ∨
    (ep h ≤ r ∧ ((c h - snap h r : ℤ) : WithBot ℤ) ≤ fresh)

theorem epoch_sweep_exact (A : Finset G) (ep : G → Fin E) (c d : G → ℤ)
    (snap : G → Fin E → ℤ) (birth : ∀ g, snap g (ep g) = 0) (h : G) (hh : h ∈ A) :
    h ∈ Finset.univ.biUnion (epochVictims A ep c d snap) ↔ PairwiseEliminated A ep c d snap h := by
  rw [op3_bidirectional_epoch_register_iff _ _ _ _ _ birth]
  simp only [Finset.mem_biUnion, Finset.mem_univ, true_and, epochVictims, Finset.mem_filter, hh,
    BucketEliminated]
  constructor
  · rintro ⟨r,⟨he,hm⟩ | hm⟩
    · exact Or.inl (he ▸ hm)
    · exact Or.inr ⟨r,hm⟩
  · rintro (hm | ⟨r,hm⟩)
    · exact ⟨ep h,Or.inl ⟨rfl,hm⟩⟩
    · exact ⟨r,Or.inr hm⟩

/-- A sweep row holds both maxima, including bottom for an empty bucket.
The meter counts indexed field accesses, comparisons, score arithmetic and
register updates in a unit-cost RAM model. -/
structure EpochMaxima where
  earlier : WithBot ℤ
  later : WithBot ℤ
  ops : ℕ

def reduceEpoch (ep : G → Fin E) (c d : G → ℤ) (snap : G → Fin E → ℤ)
    (r : Fin E) : List G → EpochMaxima
  | [] => ⟨⊥,⊥,2⟩
  | g::gs =>
    let row := reduceEpoch ep c d snap r gs
    let born := ep g
    if born < r then
      -- Birth read/test, three score reads, two subtractions, maximum and store.
      ⟨(↑(c g - snap g r - d g) : WithBot ℤ) ⊔ row.earlier, row.later, row.ops + 9⟩
    else if born = r then
      ⟨row.earlier, (↑(c g - snap g r - d g) : WithBot ℤ) ⊔ row.later, row.ops + 10⟩
    else ⟨row.earlier,row.later,row.ops + 3⟩

private theorem reduce_epoch_spec (ep : G → Fin E) (c d : G → ℤ) (snap : G → Fin E → ℤ)
    (r : Fin E) (alive : List G) :
    let row := reduceEpoch ep c d snap r alive
    row.earlier = earlierBucket alive.toFinset ep c d snap r ∧
    row.later = laterBucket alive.toFinset ep c d snap r ∧ row.ops ≤ 10*alive.length+2 := by
  induction alive with
  | nil => simp [reduceEpoch,earlierBucket,laterBucket,bucketMax]
  | cons g gs ih =>
    obtain ⟨old,fresh,ops⟩ := ih
    simp only [earlierBucket,laterBucket,bucketMax] at old fresh ⊢
    by_cases before : ep g < r
    · simp [reduceEpoch,before,ne_of_lt before,Finset.filter_insert,old,fresh]
      omega
    · by_cases same : ep g = r
      · simp [reduceEpoch,same,Finset.filter_insert,old,fresh]
        omega
      · simp [reduceEpoch,before,same,Finset.filter_insert,old,fresh]
        omega

/-- A flag is combined in place conceptually. Only eligible later rows incur
the table and snapshot reads, subtraction, threshold test and Boolean update. -/
def laterFlag (table : Vector EpochMaxima E) (born : Fin E) (current : ℤ)
    (snap : Fin E → ℤ) : List (Fin E) → Bool × ℕ
  | [] => (false,0)
  | r::rs =>
    let tail := laterFlag table born current snap rs
    if born ≤ r then
      (decide (((current - snap r : ℤ) : WithBot ℤ) ≤ table[r.val].later) || tail.1, tail.2 + 6)
    else (tail.1,tail.2 + 1)

private theorem later_flag_spec (table : Vector EpochMaxima E) (born : Fin E) (current : ℤ)
    (snap : Fin E → ℤ) (rs : List (Fin E)) :
    let flag := laterFlag table born current snap rs
    (flag.1 = true ↔ ∃ r ∈ rs, born ≤ r ∧ ((current - snap r : ℤ) : WithBot ℤ) ≤ table[r.val].later) ∧
      flag.2 ≤ 6*rs.length := by
  induction rs with
  | nil => simp [laterFlag]
  | cons r rs ih =>
    obtain ⟨flag,meter⟩ := ih
    by_cases eligible : born ≤ r <;> simp [laterFlag,eligible,flag] <;> omega

structure EpochSweepResult (G : Type) where
  victims : List G
  ops : ℕ

def emitVictims (table : Vector EpochMaxima E) (epochs : List (Fin E))
    (ep : G → Fin E) (c : G → ℤ) (snap : G → Fin E → ℤ) : List G → EpochSweepResult G
  | [] => ⟨[],0⟩
  | h::hs =>
    let tail := emitVictims table epochs ep c snap hs
    let born := ep h
    let current := c h
    let later := laterFlag table born current (snap h) epochs
    let flag := decide ((current : WithBot ℤ) ≤ table[born.val].earlier) || later.1
    -- Two candidate reads, birth-row read/test, flag combination and output test.
    if flag then ⟨h :: tail.victims, tail.ops + later.2 + 7⟩
    else ⟨tail.victims, tail.ops + later.2 + 6⟩

omit [DecidableEq G] in
private theorem emission_spec (table : Vector EpochMaxima E) (epochs : List (Fin E))
    (ep : G → Fin E) (c : G → ℤ) (snap : G → Fin E → ℤ) (alive : List G) :
    let out := emitVictims table epochs ep c snap alive
    (∀ h, h ∈ out.victims ↔ h ∈ alive ∧
      ((c h : WithBot ℤ) ≤ table[(ep h).val].earlier ∨ ∃ r ∈ epochs, ep h ≤ r ∧
        ((c h - snap h r : ℤ) : WithBot ℤ) ≤ table[r.val].later)) ∧
    out.victims.Sublist alive ∧ out.ops ≤ alive.length * (6*epochs.length+7) := by
  induction alive with
  | nil => simp [emitVictims]
  | cons g gs ih =>
    obtain ⟨members,sub,meter⟩ := ih
    obtain ⟨flag,work⟩ := later_flag_spec table (ep g) (c g) (snap g) epochs
    dsimp only [emitVictims]
    split
    next yes =>
      simp only [Bool.or_eq_true,decide_eq_true_eq,flag] at yes
      refine ⟨fun h => ?_,sub.cons_cons g,?_⟩
      · simp only [List.mem_cons,members]
        grind
      · simp only [List.length_cons,Nat.add_mul,one_mul]
        omega
    next no =>
      simp only [Bool.or_eq_true,decide_eq_true_eq,flag] at no
      refine ⟨fun h => ?_,sub.cons g,?_⟩
      · simp only [List.mem_cons,members]
        grind
      · simp only [List.length_cons,Nat.add_mul,one_mul]
        omega

/-- Materialize both maxima once per epoch in an indexed vector. Then visit
each live list entry once and emit it at most once, regardless of how many
epochs eliminate it. The extra three units per row pay for materialization,
reading its local counter and accumulating it into the sweep total. -/
def meteredEpochSweep (alive : List G) (ep : G → Fin E) (c d : G → ℤ) (snap : G → Fin E → ℤ) :
    EpochSweepResult G :=
  let epochs := List.finRange E
  let table := Vector.ofFn fun r => reduceEpoch ep c d snap r alive
  let out := emitVictims table epochs ep c snap alive
  ⟨out.victims, (epochs.map (fun r => table[r.val].ops + 3)).sum + out.ops⟩

theorem metered_epoch_sweep_exact (alive : List G) (ep : G → Fin E) (c d : G → ℤ)
    (snap : G → Fin E → ℤ) (birth : ∀ g, snap g (ep g) = 0) (h : G) :
    h ∈ (meteredEpochSweep alive ep c d snap).victims ↔
      h ∈ alive ∧ PairwiseEliminated alive.toFinset ep c d snap h := by
  rw [op3_bidirectional_epoch_register_iff _ _ _ _ _ birth]
  let table := Vector.ofFn fun r => reduceEpoch ep c d snap r alive
  have eqn := (emission_spec table (List.finRange E) ep c snap alive).1 h
  simpa [meteredEpochSweep,table,BucketEliminated,(reduce_epoch_spec ep c d snap _ alive).1,
    (reduce_epoch_spec ep c d snap _ alive).2.1] using eqn

omit [DecidableEq G] in
theorem metered_epoch_victims_nodup (alive : List G) (unique : alive.Nodup) (ep : G → Fin E)
    (c d : G → ℤ) (snap : G → Fin E → ℤ) : (meteredEpochSweep alive ep c d snap).victims.Nodup :=
  unique.sublist (emission_spec _ (List.finRange E) ep c snap alive).2.1

theorem metered_epoch_sweep_ops (alive : List G) (ep : G → Fin E) (c d : G → ℤ)
    (snap : G → Fin E → ℤ) :
    (meteredEpochSweep alive ep c d snap).ops ≤ 16 * (alive.length * E + alive.length + E) := by
  let table := Vector.ofFn fun r => reduceEpoch ep c d snap r alive
  have build (rs : List (Fin E)) :
      (rs.map (fun r => table[r.val].ops + 3)).sum ≤ rs.length * (10*alive.length+5) := by
    induction rs with
    | nil => simp
    | cons r rs ih =>
      have row := (reduce_epoch_spec ep c d snap r alive).2.2
      have lookup : table[r.val].ops = (reduceEpoch ep c d snap r alive).ops := by simp [table]
      simp only [List.map_cons,List.sum_cons,List.length_cons,Nat.add_mul,one_mul,lookup]
      omega
  have first := build (List.finRange E)
  have second := (emission_spec table (List.finRange E) ep c snap alive).2.2
  simp only [List.length_finRange] at first second
  calc
    _ ≤ E * (10*alive.length+5) + alive.length * (6*E+7) := Nat.add_le_add first second
    _ ≤ _ := by nlinarith

/-- The birth slot holds the current hit counter. Its historical entry is always zero. -/
def packHits (ep : G → Fin E) (current : G → ℤ) (atEpoch : G → Fin E → ℤ) (g : G) (r : Fin E) :=
  if ep g = r then current g else atEpoch g r

omit [DecidableEq G] in
theorem packed_hits_exact (ep : G → Fin E) (c : G → ℤ) (snap : G → Fin E → ℤ)
    (birth : ∀ g, snap g (ep g) = 0) (g : G) (r : Fin E) :
    packHits ep c snap g (ep g) = c g ∧ (if ep g = r then 0 else packHits ep c snap g r) = snap g r := by
  by_cases h : ep g = r
  · subst r; simp [packHits, birth]
  · simp [packHits, h]

theorem dated_registers {A : Finset G} (epoch : Fin E → ℕ) (ordered : StrictMono epoch)
    (n : ℕ) (ep : G → Fin E) (count : G → ℕ → ℤ) (d : G → ℤ)
    (birth : ∀ g, count g (epoch (ep g)) = 0) (h : G) :
    (∃ g ∈ A, d g ≤ (count g n - count g (max (epoch (ep g)) (epoch (ep h)))) -
      (count h n - count h (max (epoch (ep g)) (epoch (ep h))))) ↔
      BucketEliminated A ep (fun g => count g n) d (fun g r => count g (epoch r)) h := by
  rw [← op3_bidirectional_epoch_register_iff _ _ _ _ _ birth]
  simp only [PairwiseEliminated, ordered.monotone.map_max]

end Registers

def coinEpoch (g : Fin 3) : Fin 2 := if g = 2 then 1 else 0
abbrev FourToss := Fin 4 → Bool

/-- Product law of four independent fair tosses, in exact rational units. -/
def fourTossWeight (_ : FourToss) : ℚ := (1/2 : ℚ)^4

def fourTossProbability (event : Finset FourToss) : ℚ := ∑ ω ∈ event, fourTossWeight ω

theorem four_toss_normalized : fourTossProbability Finset.univ = 1 := by
  norm_num [fourTossProbability,fourTossWeight,Fintype.card_pi]

def traceHits (ω : FourToss) (g : Fin 3) : ℤ :=
  if g = 2 then 0 else ((List.ofFn ω).count (decide (g = 0)) : ℤ)

def traceSnap (ω : FourToss) (g : Fin 3) (r : Fin 2) : ℤ := if r = 1 then traceHits ω g else 0

def naiveAssassinatedAtBirth (ω : FourToss) : Prop :=
  4 ≤ traceHits ω 0 - min (traceHits ω 0) (traceHits ω 1)

def bidirectionalAssassinatedAtBirth (ω : FourToss) : Prop :=
  BucketEliminated Finset.univ coinEpoch (traceHits ω) (fun _ => 4) (traceSnap ω) 2

instance (ω : FourToss) : Decidable (naiveAssassinatedAtBirth ω) := by
  unfold naiveAssassinatedAtBirth
  infer_instance

instance (ω : FourToss) : Decidable (bidirectionalAssassinatedAtBirth ω) := by
  unfold bidirectionalAssassinatedAtBirth BucketEliminated
  infer_instance

def coinHits := traceHits (fun _ => true)
def coinSnap := traceSnap (fun _ => true)

theorem naive_assassination_iff_all_heads :
    ∀ ω, naiveAssassinatedAtBirth ω ↔ ω = fun _ => true := by decide

theorem bidirectional_birth_safe (ω : FourToss) : ¬ bidirectionalAssassinatedAtBirth ω := by
  unfold bidirectionalAssassinatedAtBirth
  rw [← op3_bidirectional_epoch_register_iff _ _ _ _ _ (by
    intro g; fin_cases g <;> simp [coinEpoch,traceSnap,traceHits])]
  rintro ⟨g, _, hg⟩
  fin_cases g <;> simp [coinEpoch,traceSnap,traceHits] at hg

/-- The all-heads fixed challenger wins the naive historical comparison on
exactly one of the sixteen traces. Common-birth comparison has no losing trace. -/
theorem c92_birth_assassination_vs_bidirectional_epoch :
    fourTossProbability (Finset.univ.filter fun ω => naiveAssassinatedAtBirth ω) = 1/16 ∧
    fourTossProbability (Finset.univ.filter fun ω => bidirectionalAssassinatedAtBirth ω) = 0 ∧
    (∀ ω, ¬ bidirectionalAssassinatedAtBirth ω) ∧
    4 ≤ coinHits 0 - min (coinHits 0) (coinHits 1) ∧
    ¬ BucketEliminated Finset.univ coinEpoch coinHits (fun _ => 4) coinSnap 2 := by
  refine ⟨?_, ?_, bidirectional_birth_safe, by decide, bidirectional_birth_safe _⟩
  · have event : Finset.univ.filter naiveAssassinatedAtBirth = {fun _ => true} := by
      ext ω
      simp [naive_assassination_iff_all_heads]
    rw [event]
    norm_num [fourTossProbability,fourTossWeight]
  · simp [fourTossProbability,bidirectional_birth_safe]

def epochWeight (r : ℕ) : ℚ := 1/(((r : ℚ)+1)*(r+2))

theorem epoch_weight_budget (E : ℕ) :
    ∑ r ∈ Finset.range E, epochWeight r = E/((E : ℚ)+1) := by
  induction E with
  | zero => simp
  | succ n ih =>
    rw [Finset.sum_range_succ, ih]
    push_cast
    unfold epochWeight
    field_simp; ring

theorem epoch_weight_sum_lt_one (E : ℕ) : ∑ r ∈ Finset.range E, epochWeight r < 1 := by
  rw [epoch_weight_budget]
  apply (div_lt_iff₀ (by positivity)).mpr
  linarith

section EpochRisk
open AlayaFormal.OnlineState OperationalProbe

/-- The code budget is conditional on the birth epoch. Each challenger uses
the common-birth history and may have its own remaining observation horizon. -/
theorem epoch_register_ville {η δ : ℝ} (E : ℕ) {G : Type} [Fintype G]
    (arm : Fin E → G → ProbeLaw η) (start : Fin E → G → History) (n : Fin E → G → ℕ)
    (len : Fin E → G → ℕ) (threshold : Fin E → G → ℤ) (hη : 0 < η) (hhalf : η < 1/2)
    (hδ : 0 < δ) (kraft : ∀ r, ∑ g, (1 : ℝ)/(2^len r g) ≤ 1)
    (calibration : ∀ r g, (2 : ℝ)^len r g/(δ*(epochWeight r : ℝ)) ≤ ((1-η)/η)^threshold r g) :
    ∑ r, ∑ g, umVilleCrossRisk (((1-η)/η)^threshold r g)
        (betTree (arm r g) ((1-η)/η) (n r g) (start r g) 1) ≤ δ := by
  have hw (r : Fin E) : (0 : ℝ) < epochWeight r := by
    exact_mod_cast (show 0 < epochWeight r from by unfold epochWeight; positivity)
  have hb (r : Fin E) (g : G) : umRootWealth (betTree (arm r g) ((1-η)/η) (n r g) (start r g) 1) = 1 := by
    cases n r g <;> rfl
  have hwSum : ∑ r : Fin E, (epochWeight r : ℝ) ≤ 1 := by
    have he := epoch_weight_budget E
    rw [← Fin.sum_univ_eq_sum_range] at he
    exact_mod_cast (he.le.trans (by apply (div_le_iff₀ (by positivity)).mpr; linarith) :
      ∑ r : Fin E, epochWeight r ≤ 1)
  calc
    _ ≤ ∑ r : Fin E, δ*(epochWeight r : ℝ) := by
      apply Finset.sum_le_sum
      intro r _
      calc
        _ ≤ ∑ g, δ*(epochWeight r : ℝ)*(1/(2 : ℝ)^len r g) := by
          apply Finset.sum_le_sum
          intro g _
          let a := (1-η)/η
          have ha : 0 < a := div_pos (by linarith) hη
          have risk := um_ville_unit_initial_risk _ (zpow_pos ha (threshold r g))
            (bounded_noise_bet_supermartingale (arm r g) hη hhalf (n r g) (start r g) zero_le_one) (hb r g)
          apply risk.trans
          apply (div_le_iff₀ (zpow_pos ha _)).mpr
          have h := (div_le_iff₀ (mul_pos hδ (hw r))).mp (calibration r g)
          have hp : 0 < (2 : ℝ)^len r g := by positivity
          field_simp
          dsimp [a]
          linarith only [h]
        _ ≤ _ := by rw [← Finset.mul_sum]; exact mul_le_of_le_one_right (mul_nonneg hδ.le (hw r).le) (kraft r)
    _ ≤ δ := by rw [← Finset.mul_sum]; exact mul_le_of_le_one_right hδ.le hwSum

end EpochRisk

/-! ### Likelihood on the finite observation tree -/

section Profile
variable {Y H : Type} [Fintype Y]

def pathLikelihood (p : List Y → Y → ℚ) (past : List Y) : List Y → ℚ
  | [] => 1
  | y::ys => p past y * pathLikelihood p (y::past) ys

def profileRatio (P : H → List Y → Y → ℚ) (family : Finset H) (ne : family.Nonempty)
    (Q : List Y → Y → ℚ) (ys : List Y) :=
  pathLikelihood Q [] ys / family.sup' ne (fun h => pathLikelihood (P h) [] ys)

omit [Fintype Y] in
private theorem path_nonneg (P : List Y → Y → ℚ) (hp : ∀ s y, 0 ≤ P s y) (s y : List Y) :
    0 ≤ pathLikelihood P s y := by
  induction y generalizing s with
  | nil => simp [pathLikelihood]
  | cons a y ih => exact mul_nonneg (hp _ _) (ih _)

omit [Fintype Y] in
theorem profile_le_fixed (P : H → List Y → Y → ℚ) (family : Finset H) (ne : family.Nonempty)
    (Q : List Y → Y → ℚ) (hq : ∀ s y, 0 ≤ Q s y) (ys : List Y) (h : H) (hh : h ∈ family)
    (hp : 0 < pathLikelihood (P h) [] ys) :
    profileRatio P family ne Q ys ≤ pathLikelihood Q [] ys / pathLikelihood (P h) [] ys := by
  exact div_le_div_of_nonneg_left (path_nonneg _ hq _ _) hp (Finset.le_sup' (fun q => pathLikelihood (P q) [] ys) hh)

omit [Fintype Y] in
theorem path_ratio_product (p q : List Y → Y → ℚ) (past ys : List Y) :
    pathLikelihood q past ys / pathLikelihood p past ys =
      pathLikelihood (fun s y => q s y / p s y) past ys := by
  induction ys generalizing past with
  | nil => simp [pathLikelihood]
  | cons y ys ih => simp only [pathLikelihood, mul_div_mul_comm, ih]

/-- Probability of a first crossing on any prefix, under the fixed true kernel. -/
def crossingRisk (p : List Y → Y → ℚ) (event : List Y → Prop) [DecidablePred event] :
    ℕ → List Y → ℚ
  | 0, s => if event s then 1 else 0
  | n+1, s => if event s then 1 else ∑ y, p s y * crossingRisk p event n (y::s)

omit [Fintype Y] in
private theorem path_step (p : List Y → Y → ℚ) (s : List Y) (y : Y) :
    pathLikelihood p [] (y::s).reverse = pathLikelihood p [] s.reverse * p s y := by
  have append (hist seq : List Y) :
      pathLikelihood p hist (seq ++ [y]) = pathLikelihood p hist seq * p (seq.reverse ++ hist) y := by
    induction seq generalizing hist with
    | nil => simp [pathLikelihood]
    | cons a seq ih =>
      simp [pathLikelihood, ih, List.append_assoc, mul_assoc]
  simpa using append [] s.reverse

/-- Stop at the first profile crossing and bound its true cylinder mass by
the numerator mass. This proof also handles zero-likelihood true branches. -/
theorem op3_profile_likelihood_eprocess_ville (P : H → List Y → Y → ℚ)
    (family : Finset H) (ne : family.Nonempty) (h : H) (hh : h ∈ family)
    (Q : List Y → Y → ℚ) (hp : ∀ s y, 0 ≤ P h s y)
    (hq : ∀ s y, 0 ≤ Q s y) (hq1 : ∀ s, ∑ y, Q s y = 1)
    (δ : ℚ) (hδ : 0 < δ) (n : ℕ) :
    crossingRisk (P h) (fun s => 1/δ ≤ profileRatio P family ne Q s.reverse) n [] ≤ δ := by
  let event := fun s : List Y => 1/δ ≤ profileRatio P family ne Q s.reverse
  have stop (s : List Y) (he : event s) :
      pathLikelihood (P h) [] s.reverse ≤ δ * pathLikelihood Q [] s.reverse := by
    have hpos := path_nonneg (P h) hp [] s.reverse
    have hqpos := path_nonneg Q hq [] s.reverse
    rcases hpos.eq_or_lt with hz|hpos
    · rw [← hz]; positivity
    · have hl := he.trans (profile_le_fixed P family ne Q hq _ h hh hpos)
      have ht := (div_le_div_iff₀ hδ hpos).mp hl
      linarith
  have bound (k : ℕ) (s : List Y) :
      pathLikelihood (P h) [] s.reverse * crossingRisk (P h) event k s ≤ δ*pathLikelihood Q [] s.reverse := by
    induction k generalizing s with
    | zero =>
      by_cases he : event s
      · simpa [crossingRisk, he] using stop s he
      · simp [crossingRisk, he]; exact mul_nonneg hδ.le (path_nonneg Q hq _ _)
    | succ k ih =>
      by_cases he : event s
      · simpa [crossingRisk, he] using stop s he
      · simp only [crossingRisk, ite_eq_right he, Finset.mul_sum]
        calc
          _ = ∑ y, pathLikelihood (P h) [] (y::s).reverse * crossingRisk (P h) event k (y::s) := by
                apply Finset.sum_congr rfl; intro y _; rw [path_step, mul_assoc]
          _ ≤ ∑ y, δ*pathLikelihood Q [] (y::s).reverse := Finset.sum_le_sum fun y _ => ih _
          _ = _ := by simp_rw [path_step, ← mul_assoc]; rw [← Finset.mul_sum, hq1, mul_one]
  simpa only [List.reverse_nil, pathLikelihood, one_mul, mul_one] using bound n []

end Profile

section Laplace
variable {Y : Type} [Fintype Y] [DecidableEq Y] [Nonempty Y]

/-- Most recent letter first. The prediction uses only the strict past. -/
def laplaceLikelihood : List Y → ℚ
  | [] => 1
  | y :: s => laplaceLikelihood s * (((s.count y : ℚ)+1) / (s.length + (Fintype.card Y : ℚ)))

def factorialMass (s : List Y) : ℕ := ∏ y : Y, (s.count y).factorial

omit [Nonempty Y] in
private theorem factorialMass_cons (y : Y) (s : List Y) :
    factorialMass (y::s) = (s.count y + 1) * factorialMass s := by
  classical
  have hy : y ∈ (Finset.univ : Finset Y) := Finset.mem_univ _
  unfold factorialMass
  rw [← Finset.mul_prod_erase _ _ hy, ← Finset.mul_prod_erase _ (fun i => (s.count i).factorial) hy]
  have ht : (∏ j ∈ Finset.univ.erase y, ((y::s).count j).factorial) =
      ∏ j ∈ Finset.univ.erase y, (s.count j).factorial := by
    apply Finset.prod_congr rfl
    intro j hj
    simp [(Finset.mem_erase.mp hj).1.symm]
  rw [ht, List.count_cons_self, Nat.factorial_succ, Nat.mul_assoc]

theorem laplace_exact (s : List Y) :
    laplaceLikelihood s = (factorialMass s : ℚ) * (Fintype.card Y - 1).factorial /
      (s.length + (Fintype.card Y - 1)).factorial := by
  have hm := Fintype.card_pos (α := Y)
  induction s with
  | nil => simp [laplaceLikelihood, factorialMass, Nat.factorial_ne_zero]
  | cons y s ih =>
    simp only [laplaceLikelihood, List.length_cons, factorialMass_cons, Nat.cast_mul, Nat.cast_add,
      Nat.cast_one, ih]
    rw [show s.length+1+(Fintype.card Y-1) = (s.length+(Fintype.card Y-1))+1 by omega,
      Nat.factorial_succ, Nat.cast_mul]
    have eq : s.length + (Fintype.card Y-1) + 1 = s.length + Fintype.card Y := by omega
    rw [eq]
    push_cast
    have hden : (0 : ℚ) < s.length + Fintype.card Y := by positivity
    field_simp

omit [Nonempty Y] in
private theorem letters_sum (s : List Y) : ∑ y : Y, s.count y = s.length := by
  induction s with
  | nil => simp
  | cons y s ih => simp [List.count_cons, Finset.sum_add_distrib, ih]

/-- Any IID likelihood, including the maximizing empirical distribution, is
bounded by the reciprocal of the size of its type class. -/
theorem op3_laplace_mixture_log_regret (s : List Y) (p : Y → ℚ)
    (hp : ∀ y, 0 ≤ p y) (mass : ∑ y, p y = 1) :
    (∏ y : Y, p y ^ s.count y) / laplaceLikelihood s ≤
      (s.length + (Fintype.card Y-1)).choose (Fintype.card Y-1) ∧
    (s.length + (Fintype.card Y-1)).choose (Fintype.card Y-1) ≤
      (s.length + Fintype.card Y)^(Fintype.card Y) := by
  classical
  let M := Fintype.card Y
  let k := M-1
  let n := s.length
  let N := fun y => s.count y
  have hm : 0 < M := Fintype.card_pos
  have total : ∑ y, N y = n := letters_sum s
  have ht : N ∈ Finset.piAntidiag (Finset.univ : Finset Y) n := by simp [total]
  have term (m : Y → ℕ) : 0 ≤ (Nat.multinomial Finset.univ m : ℚ) * ∏ y, p y ^ m y :=
    mul_nonneg (Nat.cast_nonneg _) (Finset.prod_nonneg fun y _ => pow_nonneg (hp y) _)
  have hterm := Finset.single_le_sum (fun i _ => term i) ht
  rw [← Finset.sum_pow_eq_sum_piAntidiag, mass, one_pow] at hterm
  have mult := Nat.multinomial_spec Finset.univ N
  rw [total] at mult
  have ratio : factorialMass s * Nat.multinomial Finset.univ N = n.factorial := mult
  have combin := Nat.add_choose_mul_factorial_mul_factorial n k
  have hc : (((n+k).choose k : ℕ) : ℚ) * n.factorial * k.factorial = (n+k).factorial := by exact_mod_cast combin
  have hm' : (factorialMass s : ℚ) * Nat.multinomial Finset.univ N = n.factorial := by exact_mod_cast ratio
  have hmult : (0 : ℚ) < Nat.multinomial Finset.univ N := by exact_mod_cast Nat.multinomial_pos Finset.univ N
  have hf : 0 < factorialMass s := Finset.prod_pos fun _ _ => Nat.factorial_pos _
  have hq : 0 < laplaceLikelihood s := by rw [laplace_exact]; positivity
  constructor
  · apply (div_le_iff₀ hq).mpr
    rw [laplace_exact]
    change (∏ y, p y ^ N y) ≤ ((n+k).choose k : ℚ) * ((factorialMass s : ℚ)*k.factorial/(n+k).factorial)
    have eq : ((n+k).choose k : ℚ)*((factorialMass s : ℚ)*k.factorial/(n+k).factorial) *
        Nat.multinomial Finset.univ N = 1 := by
      field_simp
      linear_combination ((n+k).choose k : ℚ) * (k.factorial : ℚ) * hm' + hc
    exact le_of_mul_le_mul_right (by rw [eq]; linarith only [hterm]) hmult
  · apply (Nat.choose_le_pow _ _).trans
    apply (Nat.pow_le_pow_left (show n+k ≤ n+M by dsimp [k]; omega) _).trans
    exact Nat.pow_le_pow_right (by omega : 0 < n+M)  (by omega)

theorem empirical_likelihood_regret (s : List Y) (hs : 0 < s.length) :
    (∏ y : Y, ((s.count y : ℚ)/s.length)^(s.count y)) / laplaceLikelihood s ≤
      (s.length+(Fintype.card Y-1)).choose (Fintype.card Y-1) := by
  have hn : (0 : ℚ) < s.length := by exact_mod_cast hs
  apply (op3_laplace_mixture_log_regret s _ (fun _ => by positivity) ?_).1
  rw [← Finset.sum_div, ← Nat.cast_sum, letters_sum, div_self hn.ne']

theorem laplace_action_log_regret {A : Type} [Fintype A] (samples : A → List Y) (N : ℕ)
    (hN : ∀ a, (samples a).length ≤ N) (p : A → Y → ℚ) (hp : ∀ a y, 0 ≤ p a y)
    (mass : ∀ a, ∑ y, p a y = 1)
    (supported : ∀ a, 0 < (∏ y, p a y ^ (samples a).count y) / laplaceLikelihood (samples a)) :
    (∑ a, Real.log (((∏ y, p a y ^ (samples a).count y) / laplaceLikelihood (samples a) : ℚ) : ℝ)) ≤
      Fintype.card A * (Fintype.card Y * Real.log (N + (Fintype.card Y : ℝ))) := by
  let M := Fintype.card Y
  have one (a : A) := op3_laplace_mixture_log_regret (samples a) (p a) (hp a) (mass a)
  calc
    _ ≤ ∑ _ : A, (M : ℝ) * Real.log (N + (M : ℝ)) := by
      apply Finset.sum_le_sum
      intro a _
      rw [← Real.log_pow]
      apply Real.log_le_log (by exact_mod_cast supported a)
      have count := (one a).2.trans (Nat.pow_le_pow_left (Nat.add_le_add_right (hN a) M) M)
      have ub := (one a).1.trans (Nat.cast_le.mpr count)
      exact_mod_cast ub
    _ = _ := by simp [M]

end Laplace

/-! ### Finite reset walks and adaptive schedules -/

inductive ResetWalk {Z : Type} (edge : Z → ℕ → Z → Prop) : Z → ℕ → Z → Prop
  | stay (z : Z) : ResetWalk edge z 0 z
  | step {u v w : Z} {c k : ℕ} : edge u c v → ResetWalk edge v k w → ResetWalk edge u (c+k) w

noncomputable def resetDistance {Z : Type} (edge : Z → ℕ → Z → Prop) (u v : Z) : WithTop ℕ :=
  open Classical in if h : ∃ k, ResetWalk edge u k v then ↑(Nat.find h) else ⊤

theorem reset_distance_finite_iff {Z : Type} (edge : Z → ℕ → Z → Prop) (u v : Z) :
    resetDistance edge u v ≠ ⊤ ↔ ∃ k, ResetWalk edge u k v := by
  classical
  unfold resetDistance
  split <;> simp_all

section Macro
variable {Z A Y : Type} [Fintype Y] [Nonempty Y]
variable (edge : Z → ℕ → Z → Prop) (step : Z → A → Y → Z) (base : Z) (cost : A → ℕ)

noncomputable def macroPrice (a : A) : WithTop ℕ :=
  cost a + Finset.univ.sup' Finset.univ_nonempty (fun y => resetDistance edge (step base a y) base)

theorem op3_reset_macro_probe_effective_cost (a : A)
    (returns : ∀ y, ∃ k, ResetWalk edge (step base a y) k base) :
    macroPrice edge step base cost a ≠ ⊤ ∧ ∀ y, ∃ k,
      ResetWalk edge (step base a y) k base ∧
      (∀ j, ResetWalk edge (step base a y) j base → k ≤ j) ∧
      (↑(cost a + k) : WithTop ℕ) ≤ macroPrice edge step base cost a := by
  classical
  let d := fun y => Nat.find (returns y)
  have eqD (y) : resetDistance edge (step base a y) base = (d y : WithTop ℕ) := by
    simp [resetDistance, returns y, d]
  have heq : macroPrice edge step base cost a =
      ((cost a + Finset.univ.sup' Finset.univ_nonempty d : ℕ) : WithTop ℕ) := by
    simp only [macroPrice, eqD, Nat.cast_add]
    congr 1
    obtain ⟨i, hi, he⟩ := Finset.exists_mem_eq_sup' Finset.univ_nonempty d
    apply le_antisymm
    · apply Finset.sup'_le
      intro j hj
      exact_mod_cast Finset.le_sup' d hj
    · rw [he]
      exact Finset.le_sup' (fun y => (d y : WithTop ℕ)) hi
  rw [heq]
  refine ⟨WithTop.coe_ne_top, fun y => ⟨d y, Nat.find_spec (returns y), fun j hj => Nat.find_min' _ hj, ?_⟩⟩
  exact_mod_cast Nat.add_le_add_left (Finset.le_sup' d (Finset.mem_univ y)) (cost a)

theorem irreversible_outcome_has_infinite_price (a : A) (y : Y)
    (noReturn : ¬ ∃ k, ResetWalk edge (step base a y) k base) :
    macroPrice edge step base cost a = ⊤ := by
  have unreachable : resetDistance edge (step base a y) base = ⊤ := by
    classical
    simp [resetDistance,noReturn]
  have hi := Finset.le_sup' (fun z => resetDistance edge (step base a z) base) (Finset.mem_univ y)
  rw [unreachable] at hi
  simp [macroPrice, top_unique hi]

end Macro

inductive ProbeSchedule (A Y : Type) where
  | done
  | probe (a : A) (outcome : Y → ProbeSchedule A Y)

/-- Policies branch on the actual outcome. Each node is entered back at base. -/
def scheduleCharge {A Y : Type} [Fintype Y] (p : A → Y → ℚ) (charge : A → Y → ℚ) :
    ProbeSchedule A Y → ℚ
  | .done => 0
  | .probe a next => ∑ y, p a y * (charge a y + scheduleCharge p charge (next y))

noncomputable def leastResetCost {Z : Type} {edge : Z → ℕ → Z → Prop} {u v : Z}
    (h : ∃ k, ResetWalk edge u k v) : ℕ := open Classical in Nat.find h

theorem reset_schedule_charge {Z A Y : Type} [Fintype Y] [Nonempty Y]
    (edge : Z → ℕ → Z → Prop) (step : Z → A → Y → Z) (base : Z) (cost : A → ℕ)
    (ret : ∀ a y, ∃ k, ResetWalk edge (step base a y) k base)
    (p : A → Y → ℚ) (hp : ∀ a y, 0 ≤ p a y) (s : ProbeSchedule A Y) :
    let d := fun a y => leastResetCost (ret a y)
    scheduleCharge p (fun a y => (cost a + d a y : ℕ)) s ≤
      scheduleCharge p (fun a _ => (cost a + Finset.univ.sup' Finset.univ_nonempty (d a) : ℕ)) s := by
  classical
  dsimp only
  induction s with
  | done => rfl
  | probe a next ih =>
    apply Finset.sum_le_sum
    intro y _
    apply mul_le_mul_of_nonneg_left _ (hp a y)
    apply add_le_add _ (ih y)
    exact Nat.cast_le.mpr (Nat.add_le_add_left
      (Finset.le_sup' (fun j => leastResetCost (ret a j)) (Finset.mem_univ y)) (cost a))

theorem reset_efficiency_minimizer {A Y : Type} [Fintype Y] [Nonempty Y] (menu : Finset A)
    (hne : menu.Nonempty) (cost : A → ℕ) (d : A → Y → ℕ) (KL : A → ℚ) (hKL : ∀ a ∈ menu, 0 < KL a) :
    let eff := fun a => cost a + Finset.univ.sup' Finset.univ_nonempty (d a)
    ∃ a ∈ menu, (∀ y, ((cost a + d a y : ℕ) : ℚ)/KL a ≤ (eff a : ℚ)/KL a) ∧
      (eff a : ℚ)/KL a = menu.inf' hne (fun j => (eff j : ℚ)/KL j) := by
  dsimp only
  obtain ⟨a, ha, he⟩ := Finset.exists_mem_eq_inf' hne
    (fun j => ((cost j + Finset.univ.sup' Finset.univ_nonempty (d j) : ℕ) : ℚ)/KL j)
  refine ⟨a, ha, fun y => div_le_div_of_nonneg_right ?_ (hKL a ha).le, he.symm⟩
  exact_mod_cast Nat.add_le_add_left (Finset.le_sup' (d a) (Finset.mem_univ y)) (cost a)

end AlayaFormal.JointExecution.OpenFrontiers
