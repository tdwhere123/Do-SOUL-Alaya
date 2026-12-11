module

public import Mathlib.Data.Finset.Card
public import Mathlib.Data.Fintype.Card
public import Mathlib.Combinatorics.SimpleGraph.Coloring.Vertex
public import Mathlib.Combinatorics.SimpleGraph.Clique
public import Mathlib.Combinatorics.SimpleGraph.Finite

@[expose] public section

/-!
# Identity Quotient Graph Chromatic Count Intervals and Mycielskian Gap

Formalizes Volume I §1.6 (Proposition 3.1) and Volume III §I.2 (§B.4):
- World-incompatibility graph derived from interpretation satisfaction; under explicit 2-Helly
  extension, the minimum consistent world-partition equals the exact chromatic number, between
  clique number and maximum degree plus one. Independent-set worlds realize `C₅`; a three-item
  hypergraph conflict proves why the 2-Helly assumption cannot be dropped.
- **Proposition 3.1(1)**: Exact contiguous interval of feasible distinct instance counts
  `[k_min, min(|V|, |I|)]` on any finite `(E, Δ)` quotient graph `G`, and complete-graph
  uniqueness criterion (`|f(V)| = |V|` uniquely iff `G = ⊤`).
- **Proposition 3.1(2)**: Polynomial `r`-clique lower-bound certificate `r ≤ c` for any valid
  `c`-coloring, explicit five-cycle `C₅` witness (`CliqueFree 3`, `¬ Colorable 2`, `Colorable 3`),
  and the full **Mycielskian triangle-free sequence** `mycielskiSeq m` proving an unbounded gap
  between clique size `ω = 2` (`CliqueFree 3` with edges) and minimum instance count `χ = m + 2`.
The prescribed module owns the world-model/coloring bridge and its existing graph constructions;
the fixed four-file ownership boundary keeps their proofs together here.
-/

namespace AlayaFormal.Epistemic

/-- Distinct evidence items conflict precisely when no interpretation satisfies both. -/
def worldConflictGraph {World EvidenceItem : Type*}
    (satisfies : World → EvidenceItem → Prop) : SimpleGraph EvidenceItem where
  Adj e f := e ≠ f ∧ ¬ ∃ w, satisfies w e ∧ satisfies w f
  symm := ⟨fun _ _ h ↦ ⟨h.1.symm, fun ⟨w, hw⟩ ↦ h.2 ⟨w, hw.2, hw.1⟩⟩⟩
  loopless := ⟨fun _ h ↦ h.1 rfl⟩

/-- A 2-Helly extension contract includes empty and singleton subsets explicitly. -/
def PairwiseWorldExtension {World E : Type*} (satisfies : World → E → Prop) : Prop :=
  ∀ S : Set E, (∀ e ∈ S, ∀ f ∈ S, ∃ w, satisfies w e ∧ satisfies w f) →
    ∃ w, ∀ e ∈ S, satisfies w e

/-- A partition into at most `k` labeled, world-consistent classes; empty classes are harmless. -/
def ConsistentWorldPartition {World E : Type*} (satisfies : World → E → Prop) (k : ℕ) : Prop :=
  ∃ c : E → Fin k, ∀ j, ∃ w, ∀ e, c e = j → satisfies w e

/-- Exact minimum class count, rather than a clique lower-bound surrogate. -/
noncomputable def worldPartitionNumber {World E : Type*}
    (satisfies : World → E → Prop) : ℕ := sInf {k | ConsistentWorldPartition satisfies k}

theorem world_partition_iff_colorable {World E : Type*} (satisfies : World → E → Prop)
    (individual : ∀ e, ∃ w, satisfies w e) (helly : PairwiseWorldExtension satisfies) (k : ℕ) :
    ConsistentWorldPartition satisfies k ↔ (worldConflictGraph satisfies).Colorable k := by
  classical
  constructor
  · rintro ⟨c, hc⟩
    refine ⟨SimpleGraph.Coloring.mk c ?_⟩
    intro e f hconf heq
    obtain ⟨w, hw⟩ := hc (c f)
    exact hconf.2 ⟨w, hw e heq, hw f rfl⟩
  · rintro ⟨c⟩
    refine ⟨c, fun j ↦ ?_⟩
    obtain ⟨w, hw⟩ := helly {e | c e = j} (by
      intro e he f hf
      by_cases h : e = f
      · subst f
        obtain ⟨w, hw⟩ := individual e
        exact ⟨w, hw, hw⟩
      · by_contra hno
        exact c.valid ⟨h, hno⟩ (he.trans hf.symm))
    exact ⟨w, fun e he ↦ hw e he⟩

/-- The world-partition minimum is the actual Mathlib chromatic number under 2-Helly. -/
theorem world_partition_number_eq_chromatic {World E : Type*} [Fintype E]
    (satisfies : World → E → Prop) (individual : ∀ e, ∃ w, satisfies w e)
    (helly : PairwiseWorldExtension satisfies) :
    (worldPartitionNumber satisfies : ℕ∞) = (worldConflictGraph satisfies).chromaticNumber := by
  have hset : {k | ConsistentWorldPartition satisfies k} =
      {k | (worldConflictGraph satisfies).Colorable k} := by
    ext k
    exact world_partition_iff_colorable satisfies individual helly k
  rw [(worldConflictGraph satisfies).colorable_of_fintype.chromaticNumber_eq_sInf,
    worldPartitionNumber, hset]

/-- Constructive greedy coloring: at a newly inserted vertex at most `Δ` colors are blocked. -/
theorem colorable_degree_bound {V : Type*} [Fintype V] (G : SimpleGraph V) (Δ : ℕ)
    [DecidableRel G.Adj]
    (hΔ : ∀ v, G.degree v ≤ Δ) : G.Colorable (Δ + 1) := by
  classical
  have extend (s : Finset V) : ∃ c : V → Fin (Δ + 1),
      ∀ u ∈ s, ∀ v ∈ s, G.Adj u v → c u ≠ c v := by
    induction s using Finset.induction_on with
    | empty => exact ⟨fun _ ↦ 0, by simp⟩
    | @insert a s _ha ih =>
      obtain ⟨c, hc⟩ := ih
      let used := ((G.neighborFinset a).filter (· ∈ s)).image c
      have hused : used.card ≤ Δ :=
        (Finset.card_image_le.trans (Finset.card_filter_le _ _)).trans (hΔ a)
      have hex : ∃ j : Fin (Δ + 1), j ∉ used := by
        by_contra h
        have hall : Finset.univ ⊆ used := fun j _ ↦ by simpa using not_exists.mp h j
        have hcard := Finset.card_le_card hall
        simp only [Finset.card_univ, Fintype.card_fin] at hcard
        omega
      obtain ⟨j, hj⟩ := hex
      refine ⟨Function.update c a j, ?_⟩
      intro u hu v hv huv
      by_cases hua : u = a
      · subst u
        have hva : v ≠ a := (G.ne_of_adj huv).symm
        rw [Function.update_self, Function.update_of_ne hva]
        intro heq
        exact hj (heq ▸ Finset.mem_image_of_mem c (Finset.mem_filter.mpr
          ⟨(G.mem_neighborFinset _ v).mpr huv, (Finset.mem_insert.mp hv).resolve_left hva⟩))
      · by_cases hva : v = a
        · subst v
          rw [Function.update_of_ne hua, Function.update_self]
          intro heq
          exact hj (heq.symm ▸ Finset.mem_image_of_mem c (Finset.mem_filter.mpr
            ⟨(G.mem_neighborFinset _ u).mpr huv.symm,
              (Finset.mem_insert.mp hu).resolve_left hua⟩))
        · rw [Function.update_of_ne hua, Function.update_of_ne hva]
          exact hc u ((Finset.mem_insert.mp hu).resolve_left hua)
            v ((Finset.mem_insert.mp hv).resolve_left hva) huv
  obtain ⟨c, hc⟩ := extend Finset.univ
  exact ⟨SimpleGraph.Coloring.mk c (fun {u v} h ↦ hc u (Finset.mem_univ _)
    v (Finset.mem_univ _) h)⟩

/-- `ω(G) ≤ k* = χ(G) ≤ Δ(G)+1`, with all quantities tied to the world model. -/
theorem world_partition_chromatic_sandwich {World E : Type*} [Fintype E]
    (satisfies : World → E → Prop) [DecidableRel (worldConflictGraph satisfies).Adj]
    (individual : ∀ e, ∃ w, satisfies w e) (helly : PairwiseWorldExtension satisfies) :
    ((worldConflictGraph satisfies).cliqueNum : ℕ∞) ≤ worldPartitionNumber satisfies ∧
      (worldPartitionNumber satisfies : ℕ∞) = (worldConflictGraph satisfies).chromaticNumber ∧
      (worldPartitionNumber satisfies : ℕ∞) ≤ (worldConflictGraph satisfies).maxDegree + 1 := by
  have heq := world_partition_number_eq_chromatic satisfies individual helly
  refine ⟨heq ▸ (worldConflictGraph satisfies).cliqueNum_le_chromaticNumber, heq, ?_⟩
  rw [heq]
  exact (colorable_degree_bound (worldConflictGraph satisfies) _
    (worldConflictGraph satisfies).degree_le_maxDegree).chromaticNumber_le

/-- Without 2-Helly, three individually/pairwise satisfiable items can require two
world classes while their conflict graph has chromatic number one. -/
theorem three_way_conflict_without_helly :
    let sat : Fin 3 → Fin 3 → Prop := fun w e ↦ w ≠ e
    (∀ e, ∃ w, sat w e) ∧
      worldConflictGraph sat = ⊥ ∧
      ¬ PairwiseWorldExtension sat ∧
      ¬ ConsistentWorldPartition sat 1 ∧ ConsistentWorldPartition sat 2 := by
  dsimp only
  have hp : ∀ e f : Fin 3, ∃ w : Fin 3, w ≠ e ∧ w ≠ f := by decide
  refine ⟨fun e ↦ (hp e e).imp (fun _ h ↦ h.1), ?_, ?_, ?_, ?_⟩
  · ext e f
    simp only [worldConflictGraph, SimpleGraph.bot_adj, iff_false, not_and]
    exact fun _ ↦ not_not.mpr (hp e f)
  · intro h
    obtain ⟨w, hw⟩ := h Set.univ (fun e _ f _ ↦ hp e f)
    exact hw w trivial rfl
  · rintro ⟨c, hc⟩
    obtain ⟨w, hw⟩ := hc 0
    exact hw w (Subsingleton.elim _ _) rfl
  · refine ⟨fun e ↦ if e = 0 then 0 else 1, ?_⟩
    intro j
    by_cases hj : j = 0
    · subst j
      refine ⟨1, fun e he ↦ ?_⟩
      by_cases h : e = 0
      · subst e; decide
      · simp [h] at he
    · refine ⟨0, fun e he hzero ↦ ?_⟩
      subst e
      exact hj (by simpa using he.symm)

theorem three_way_world_partition_exceeds_chromatic :
    let sat : Fin 3 → Fin 3 → Prop := fun w e ↦ w ≠ e
    worldPartitionNumber sat = 2 ∧ (worldConflictGraph sat).chromaticNumber = 1 := by
  dsimp only
  let sat : Fin 3 → Fin 3 → Prop := fun w e ↦ w ≠ e
  have h := three_way_conflict_without_helly
  dsimp only at h
  have htwo : ConsistentWorldPartition sat 2 := h.2.2.2.2
  have hne : {k | ConsistentWorldPartition sat k}.Nonempty := ⟨2, htwo⟩
  have hmem := Nat.sInf_mem hne
  have hle : worldPartitionNumber sat ≤ 2 := Nat.sInf_le htwo
  have hzero : ¬ ConsistentWorldPartition sat 0 := by
    rintro ⟨c, _⟩
    exact Fin.elim0 (c 0)
  have heq : worldPartitionNumber sat = 2 := by
    have hnotone := h.2.2.2.1
    change ConsistentWorldPartition sat (worldPartitionNumber sat) at hmem
    by_contra hn
    have hor : worldPartitionNumber sat = 0 ∨ worldPartitionNumber sat = 1 := by omega
    rcases hor with hz | ho
    · exact hzero (hz ▸ hmem)
    · exact hnotone (ho ▸ hmem)
  refine ⟨heq, ?_⟩
  rw [h.2.1]
  exact SimpleGraph.chromaticNumber_bot

section Proposition31

/-- A mapping `f : V → I` on the `E`-quotient vertices `V` respects disequality edges of `G`. -/
def ValidInstanceMap {V I : Type*} (G : SimpleGraph V) (f : V → I) : Prop :=
  ∀ ⦃u v : V⦄, G.Adj u v → f u ≠ f v

/-- Any `ValidInstanceMap G f` induces a `G.Colorable |f(V)|` witness with `|f(V)| ≤ min |V| |I|`. -/
theorem prop3_1_valid_map_bounds {V I : Type*} [Fintype V] [DecidableEq V]
    [Fintype I] [DecidableEq I] (G : SimpleGraph V) (f : V → I) (hf : ValidInstanceMap G f) :
    let c := (Finset.univ.image f).card
    G.Colorable c ∧ c ≤ min (Fintype.card V) (Fintype.card I) := by
  intro c
  let img := Finset.univ.image f
  let heqv := Fintype.equivFin img
  let colFin : G.Coloring (Fin (Fintype.card img)) := SimpleGraph.Coloring.mk
    (fun v ↦ heqv ⟨f v, Finset.mem_image_of_mem f (Finset.mem_univ v)⟩)
    (fun {u v} hadj hEq ↦ hf hadj (congrArg Subtype.val (heqv.injective hEq)))
  have hc_colorable : G.Colorable c := by
    have hcard : Fintype.card img = c := Fintype.card_coe img
    rw [← hcard]
    exact ⟨colFin⟩
  have hle_V : c ≤ Fintype.card V := by
    simpa [c, Finset.card_univ] using (Finset.card_image_le (s := (Finset.univ : Finset V)) (f := f))
  have hle_I : c ≤ Fintype.card I := by
    simpa [c, Finset.card_univ] using (Finset.card_le_univ img)
  exact ⟨hc_colorable, le_min hle_V hle_I⟩

/-- Step lemma for Proposition 3.1(1): any valid map `f : V → I` of image size `c < min |V| |I|`
can be split at a duplicate vertex using an unused element of `I` to achieve image size `c + 1`. -/
theorem validInstanceMap_step {V I : Type*} [Fintype V] [DecidableEq V]
    [Fintype I] [DecidableEq I] (G : SimpleGraph V)
    {f : V → I} (hf : ValidInstanceMap G f)
    (hlt_V : (Finset.univ.image f).card < Fintype.card V)
    (hlt_I : (Finset.univ.image f).card < Fintype.card I) :
    ∃ f' : V → I, ValidInstanceMap G f' ∧
      (Finset.univ.image f').card = (Finset.univ.image f).card + 1 := by
  let img := Finset.univ.image f
  have hex_new : ∃ i_new : I, i_new ∉ img := by
    by_contra hall
    have hsub : (Finset.univ : Finset I) ⊆ img := fun i _ ↦
      Classical.byContradiction fun hni ↦ hall ⟨i, hni⟩
    have hle := Finset.card_le_card hsub
    rw [Finset.card_univ] at hle
    exact not_le_of_gt hlt_I hle
  rcases hex_new with ⟨i_new, hi_new⟩
  have hnot_inj : ¬ Function.Injective f := fun hinj ↦ by
    have hcard := Finset.card_image_of_injective Finset.univ hinj
    rw [Finset.card_univ] at hcard
    exact ne_of_lt hlt_V hcard
  have hex_dup : ∃ v₁ v₂ : V, v₁ ≠ v₂ ∧ f v₁ = f v₂ := by
    by_contra hnodup
    exact hnot_inj fun u v huv ↦ Classical.byContradiction fun hne ↦ hnodup ⟨u, v, hne, huv⟩
  rcases hex_dup with ⟨v₁, v₂, hv₁₂, hfv⟩
  let f' : V → I := Function.update f v₁ i_new
  have hf'_valid : ValidInstanceMap G f' := by
    intro u w hadj
    have huw : u ≠ w := G.ne_of_adj hadj
    by_cases hu : u = v₁
    · subst hu
      have hw : w ≠ u := huw.symm
      simp only [f', Function.update_self, Function.update_of_ne hw]
      intro heq
      exact hi_new (heq ▸ Finset.mem_image_of_mem f (Finset.mem_univ w))
    · by_cases hw : w = v₁
      · subst hw
        simp only [f', Function.update_self, Function.update_of_ne hu]
        intro heq
        exact hi_new (heq.symm ▸ Finset.mem_image_of_mem f (Finset.mem_univ u))
      · simp only [f', Function.update_of_ne hu, Function.update_of_ne hw]
        exact hf hadj
  have himg_eq : Finset.univ.image f' = insert i_new img := by
    ext i
    simp only [Finset.mem_image, Finset.mem_univ, true_and, Finset.mem_insert, img]
    constructor
    · rintro ⟨x, rfl⟩
      by_cases hx : x = v₁
      · subst hx; simp [f']
      · right; exact ⟨x, by simp [f', Function.update_of_ne hx]⟩
    · rintro (rfl | ⟨x, rfl⟩)
      · exact ⟨v₁, by simp [f']⟩
      · by_cases hx : x = v₁
        · subst hx
          exact ⟨v₂, by simp [f', Function.update_of_ne hv₁₂.symm, hfv]⟩
        · exact ⟨x, by simp [f', Function.update_of_ne hx]⟩
  refine ⟨f', hf'_valid, ?_⟩
  rw [himg_eq, Finset.card_insert_of_notMem hi_new]

/-- Proposition 3.1(1) (Vol. I §1.6 & Vol. III §B.4): Every integer `c` from any feasible coloring
size `k₀` up to `min |V| |I|` is realized as the distinct instance count `|f(V)|` of a valid map. -/
theorem prop3_1_chromatic_interval_realized {V I : Type*} [Fintype V] [DecidableEq V]
    [Nonempty V] [Fintype I] [DecidableEq I] (G : SimpleGraph V)
    {k₀ c : ℕ} (hcol : G.Colorable k₀) (hkc : k₀ ≤ c)
    (hc_ub : c ≤ min (Fintype.card V) (Fintype.card I)) :
    ∃ f : V → I, ValidInstanceMap G f ∧ (Finset.univ.image f).card = c := by
  rcases hcol with ⟨col₀⟩
  have hk₀_le_I : k₀ ≤ Fintype.card I := le_trans hkc (le_trans hc_ub (min_le_right _ _))
  let embI : Fin k₀ ↪ I :=
    (Fin.castLEEmb hk₀_le_I).trans (Fintype.equivFin I).symm.toEmbedding
  let f₀ : V → I := fun v ↦ embI (col₀ v)
  have hf₀_valid : ValidInstanceMap G f₀ := fun {u v} hadj heq ↦
    col₀.valid hadj (embI.injective heq)
  have hf₀_card : (Finset.univ.image f₀).card ≤ k₀ := by
    have hsub : Finset.univ.image f₀ ⊆ Finset.univ.image embI := by
      intro i hi
      rcases Finset.mem_image.mp hi with ⟨v, _, rfl⟩
      exact Finset.mem_image_of_mem embI (Finset.mem_univ (col₀ v))
    have hcard_emb : (Finset.univ.image embI).card = k₀ := by
      rw [Finset.card_image_of_injective _ embI.injective, Finset.card_univ, Fintype.card_fin]
    exact hcard_emb ▸ Finset.card_le_card hsub
  obtain ⟨d, hd⟩ : ∃ d, c = (Finset.univ.image f₀).card + d :=
    ⟨c - (Finset.univ.image f₀).card, by omega⟩
  rw [hd]
  have hbound : (Finset.univ.image f₀).card + d ≤ min (Fintype.card V) (Fintype.card I) :=
    hd ▸ hc_ub
  clear hd hkc hc_ub
  induction d with
  | zero => exact ⟨f₀, hf₀_valid, Nat.add_zero _⟩
  | succ d ih =>
    rcases ih (by omega) with ⟨fd, hfd_valid, hfd_card⟩
    have hlt_min : (Finset.univ.image fd).card < min (Fintype.card V) (Fintype.card I) := by omega
    rcases validInstanceMap_step G hfd_valid
      (lt_of_lt_of_le hlt_min (min_le_left _ _))
      (lt_of_lt_of_le hlt_min (min_le_right _ _)) with ⟨fd', hfd'_valid, hfd'_card⟩
    exact ⟨fd', hfd'_valid, by omega⟩

/-- Proposition 3.1(1), complete-graph uniqueness criterion: when `|I| ≥ |V|`, every valid
instance assignment has image size `|V|` if and only if `G = ⊤` (`K_n`). -/
theorem prop3_1_unique_max_count_iff_complete {V I : Type*} [Fintype V] [DecidableEq V]
    [Fintype I] [DecidableEq I] (G : SimpleGraph V) (hI : Fintype.card V ≤ Fintype.card I) :
    (∀ f : V → I, ValidInstanceMap G f → (Finset.univ.image f).card = Fintype.card V) ↔
      G = ⊤ := by
  let emb : V ↪ I :=
    (Fintype.equivFin V).toEmbedding.trans
      ((Fin.castLEEmb hI).trans (Fintype.equivFin I).symm.toEmbedding)
  constructor
  · intro hall
    ext u v
    simp only [SimpleGraph.top_adj]
    constructor
    · exact G.ne_of_adj
    · intro huv
      by_contra hnot_adj
      let f_merge : V → I := Function.update emb u (emb v)
      have hvalid : ValidInstanceMap G f_merge := by
        intro x y hadj
        have hxy : x ≠ y := G.ne_of_adj hadj
        by_cases hx : x = u
        · subst hx
          have hy_ne_u : y ≠ x := hxy.symm
          have hy_ne_v : y ≠ v := fun hyv ↦ hnot_adj (hyv ▸ hadj)
          simp only [f_merge, Function.update_self, Function.update_of_ne hy_ne_u]
          exact fun h ↦ hy_ne_v (emb.injective h.symm)
        · by_cases hy : y = u
          · subst hy
            have hx_ne_v : x ≠ v := fun hxv ↦ hnot_adj ((hxv ▸ hadj).symm)
            simp only [f_merge, Function.update_self, Function.update_of_ne hx]
            exact fun h ↦ hx_ne_v (emb.injective h)
          · simp only [f_merge, Function.update_of_ne hx, Function.update_of_ne hy]
            exact fun h ↦ hxy (emb.injective h)
      have hcard_eq := hall f_merge hvalid
      have himg_sub : Finset.univ.image f_merge ⊆ (Finset.univ.erase u).image emb := by
        intro i hi
        rcases Finset.mem_image.mp hi with ⟨x, _, rfl⟩
        by_cases hx : x = u
        · subst hx
          simp only [f_merge, Function.update_self]
          exact Finset.mem_image_of_mem emb (Finset.mem_erase.mpr ⟨huv.symm, Finset.mem_univ v⟩)
        · simp only [f_merge, Function.update_of_ne hx]
          exact Finset.mem_image_of_mem emb (Finset.mem_erase.mpr ⟨hx, Finset.mem_univ x⟩)
      have hle := Finset.card_le_card himg_sub
      rw [Finset.card_image_of_injective _ emb.injective,
        Finset.card_erase_of_mem (Finset.mem_univ u), Finset.card_univ] at hle
      have hpos : 0 < Fintype.card V := Fintype.card_pos_iff.mpr ⟨u⟩
      omega
  · rintro rfl f hf
    have hinj : Function.Injective f := fun u v huv ↦
      Classical.byContradiction fun hne ↦ hf hne huv
    simpa [Finset.card_univ] using Finset.card_image_of_injective Finset.univ hinj

/-- Proposition 3.1(2): An `r`-clique certifies `r ≤ c` for every feasible `c`-coloring (`r ≤ χ(G)`). -/
theorem prop3_1_clique_le_colorable {V : Type*} (G : SimpleGraph V)
    {r c : ℕ} {s : Finset V} (hclique : G.IsNClique r s) (hcol : G.Colorable c) :
    r ≤ c := by
  by_contra hlt
  exact hcol.cliqueFree (Nat.lt_of_not_ge hlt) s hclique

/-- Five-cycle `C₅` witness (`ω(C₅) = 2 < 3 = χ(C₅)`): triangle-free (`CliqueFree 3`),
3-colorable, and not 2-colorable (Vol. III §B.4). -/
def cycle5Adj (u v : Fin 5) : Prop :=
  ((u.val + 1) % 5 = v.val) ∨ ((v.val + 1) % 5 = u.val)

def cycle5 : SimpleGraph (Fin 5) where
  Adj := cycle5Adj
  symm := ⟨fun _ _ h ↦ h.symm⟩
  loopless := ⟨fun u h ↦ by
    rcases u with ⟨val, hlt⟩
    dsimp [cycle5Adj] at h
    omega⟩

theorem cycle5_gap_two_vs_three :
    cycle5.CliqueFree 3 ∧ ¬ cycle5.Colorable 2 ∧ cycle5.Colorable 3 := by
  refine ⟨?_, ?_, ?_⟩
  · intro s hs
    rcases Finset.card_eq_three.mp hs.2 with ⟨a, b, c, hab_ne, hac_ne, hbc_ne, rfl⟩
    have hab : cycle5Adj a b := hs.1 (Finset.mem_insert_self a _)
      (Finset.mem_insert_of_mem (Finset.mem_insert_self b _)) hab_ne
    have hac : cycle5Adj a c := hs.1 (Finset.mem_insert_self a _)
      (Finset.mem_insert_of_mem (Finset.mem_insert_of_mem (Finset.mem_singleton_self c))) hac_ne
    have hbc : cycle5Adj b c := hs.1
      (Finset.mem_insert_of_mem (Finset.mem_insert_self b _))
      (Finset.mem_insert_of_mem (Finset.mem_insert_of_mem (Finset.mem_singleton_self c))) hbc_ne
    rcases a with ⟨va, ha⟩
    rcases b with ⟨vb, hb⟩
    rcases c with ⟨vc, hc⟩
    dsimp [cycle5Adj] at hab hac hbc
    omega
  · rintro ⟨col⟩
    have h01 : col 0 ≠ col 1 := col.valid (Or.inl rfl : cycle5Adj 0 1)
    have h12 : col 1 ≠ col 2 := col.valid (Or.inl rfl : cycle5Adj 1 2)
    have h23 : col 2 ≠ col 3 := col.valid (Or.inl rfl : cycle5Adj 2 3)
    have h34 : col 3 ≠ col 4 := col.valid (Or.inl rfl : cycle5Adj 3 4)
    have h40 : col 4 ≠ col 0 := col.valid (Or.inl rfl : cycle5Adj 4 0)
    rcases c0 : col 0 with ⟨v0, hv0⟩
    rcases c1 : col 1 with ⟨v1, hv1⟩
    rcases c2 : col 2 with ⟨v2, hv2⟩
    rcases c3 : col 3 with ⟨v3, hv3⟩
    rcases c4 : col 4 with ⟨v4, hv4⟩
    rw [c0, c1] at h01; rw [c1, c2] at h12; rw [c2, c3] at h23
    rw [c3, c4] at h34; rw [c4, c0] at h40
    have e01 : v0 ≠ v1 := fun h ↦ h01 (Fin.ext h)
    have e12 : v1 ≠ v2 := fun h ↦ h12 (Fin.ext h)
    have e23 : v2 ≠ v3 := fun h ↦ h23 (Fin.ext h)
    have e34 : v3 ≠ v4 := fun h ↦ h34 (Fin.ext h)
    have e40 : v4 ≠ v0 := fun h ↦ h40 (Fin.ext h)
    omega
  · refine ⟨SimpleGraph.Coloring.mk
      (fun i : Fin 5 ↦ if i.val = 0 ∨ i.val = 2 then (0 : Fin 3)
        else if i.val = 1 ∨ i.val = 3 then 1 else 2) ?_⟩
    intro u v hadj
    rcases u with ⟨vu, hu⟩
    rcases v with ⟨vv, hv⟩
    dsimp [cycle5, cycle5Adj] at hadj
    intro hEq
    have hval := congrArg Fin.val hEq
    dsimp at hval
    split_ifs at hval <;> omega

/-- A world is an independent set of evidence items; all correlations remain in that set. -/
def IndependentEvidenceWorld {E : Type*} (G : SimpleGraph E) :=
  {S : Set E // ∀ e ∈ S, ∀ f ∈ S, ¬ G.Adj e f}

def independentWorldSatisfies {E : Type*} (G : SimpleGraph E)
    (w : IndependentEvidenceWorld G) (e : E) : Prop := e ∈ w.val

theorem independent_world_pair {E : Type*} (G : SimpleGraph E) (e f : E)
    (hef : ¬ G.Adj e f) :
    ∃ w, independentWorldSatisfies G w e ∧ independentWorldSatisfies G w f := by
  refine ⟨⟨{e, f}, ?_⟩, Or.inl rfl, Or.inr rfl⟩
  rintro a (rfl | rfl) b (rfl | rfl)
  · exact G.loopless.irrefl _
  · exact hef
  · exact fun h ↦ hef h.symm
  · exact G.loopless.irrefl _

theorem independent_world_model_realizes_graph {E : Type*} (G : SimpleGraph E) :
    worldConflictGraph (independentWorldSatisfies G) = G ∧
      (∀ e, ∃ w, independentWorldSatisfies G w e) ∧
      PairwiseWorldExtension (independentWorldSatisfies G) := by
  classical
  refine ⟨?_, fun e ↦ (independent_world_pair G e e (G.loopless.irrefl e)).imp
    (fun _ h ↦ h.1), ?_⟩
  · ext e f
    constructor
    · intro h
      by_contra hn
      exact h.2 (independent_world_pair G e f hn)
    · intro h
      exact ⟨G.ne_of_adj h, fun ⟨w, he, hf⟩ ↦ w.property e he f hf h⟩
  · intro S hp
    refine ⟨⟨S, ?_⟩, fun _ he ↦ he⟩
    intro e he f hf
    obtain ⟨w, hwe, hwf⟩ := hp e he f hf
    exact w.property e hwe f hwf

/-- Concrete `C₅` epistemic model: every independent evidence set is a world, so
`ω = 2 < χ = 3 = k*`. The triangle-free certificate is accompanied by an actual edge. -/
theorem cycle5_world_model_exact_gap :
    worldConflictGraph (independentWorldSatisfies cycle5) = cycle5 ∧
      cycle5.cliqueNum = 2 ∧ cycle5.chromaticNumber = 3 ∧
      worldPartitionNumber (independentWorldSatisfies cycle5) = 3 := by
  have hmodel := independent_world_model_realizes_graph cycle5
  have hχ : cycle5.chromaticNumber = 3 := by
    exact cycle5.chromaticNumber_eq_iff_colorable_not_colorable.mpr
      ⟨cycle5_gap_two_vs_three.2.2, cycle5_gap_two_vs_three.2.1⟩
  have hω : cycle5.cliqueNum = 2 := by
    have hedge : cycle5.IsClique ({0, 1} : Finset (Fin 5)) := by
      have hpair : cycle5.IsClique ({0, 1} : Set (Fin 5)) :=
        SimpleGraph.isClique_pair.mpr (fun _ ↦ Or.inl rfl)
      simpa using hpair
    have hl : 2 ≤ cycle5.cliqueNum := by
      simpa using hedge.card_le_cliqueNum
    obtain ⟨s, hs⟩ := cycle5.exists_isNClique_cliqueNum
    have hle : s.card ≤ 2 := by
      by_contra h
      obtain ⟨t, hts, htcard⟩ := Finset.exists_subset_card_eq (by omega : 3 ≤ s.card)
      exact cycle5_gap_two_vs_three.1 t
        ⟨SimpleGraph.IsClique.subset (fun _ hx ↦ hts hx) hs.1, htcard⟩
    exact le_antisymm (hs.2 ▸ hle) hl
  refine ⟨hmodel.1, hω, hχ, ?_⟩
  have heq := world_partition_number_eq_chromatic (independentWorldSatisfies cycle5)
    hmodel.2.1 hmodel.2.2
  rw [hmodel.1, hχ] at heq
  exact_mod_cast heq

/-! ### Mycielskian Construction: Unbounded Triangle-Free Chromatic Gap (`ω = 2`, `χ = m + 2`) -/

/-- Adjacency predicate of the Mycielskian of `G` on `V ⊕ V ⊕ Unit`. -/
def mycielskiAdj {V : Type*} (G : SimpleGraph V) :
    (V ⊕ V ⊕ Unit) → (V ⊕ V ⊕ Unit) → Prop
  | .inl x, .inl y => G.Adj x y
  | .inl x, .inr (.inl y) => G.Adj x y
  | .inr (.inl x), .inl y => G.Adj x y
  | .inr (.inl _), .inr (.inr ()) => True
  | .inr (.inr ()), .inr (.inl _) => True
  | _, _ => False

/-- Mycielskian simple graph `M(G)` on `V ⊕ V ⊕ Unit`. -/
def mycielskian {V : Type*} (G : SimpleGraph V) : SimpleGraph (V ⊕ V ⊕ Unit) where
  Adj := mycielskiAdj G
  symm := ⟨fun a b h ↦ by
    rcases a with xa | (xa | ⟨⟩) <;> rcases b with xb | (xb | ⟨⟩) <;>
      first | exact h.symm | exact h⟩
  loopless := ⟨fun a h ↦ by
    rcases a with xa | (xa | ⟨⟩)
    · exact G.loopless.irrefl xa h
    · exact h
    · exact h⟩

@[simp] theorem mycielskian_adj {V : Type*} (G : SimpleGraph V) (a b : V ⊕ V ⊕ Unit) :
    (mycielskian G).Adj a b = mycielskiAdj G a b := rfl

/-- If `G` is triangle-free (`CliqueFree 3`), then `mycielskian G` is also triangle-free. -/
theorem mycielskian_cliqueFree_three {V : Type*} {G : SimpleGraph V}
    (hcf : G.CliqueFree 3) : (mycielskian G).CliqueFree 3 := by
  classical
  intro s hs
  rcases Finset.card_eq_three.mp hs.2 with ⟨a, b, c, hab_ne, hac_ne, hbc_ne, rfl⟩
  have ma : a ∈ ({a, b, c} : Finset _) := Finset.mem_insert_self a _
  have mb : b ∈ ({a, b, c} : Finset _) :=
    Finset.mem_insert_of_mem (Finset.mem_insert_self b _)
  have mc : c ∈ ({a, b, c} : Finset _) :=
    Finset.mem_insert_of_mem (Finset.mem_insert_of_mem (Finset.mem_singleton_self c))
  have hab : mycielskiAdj G a b := hs.1 ma mb hab_ne
  have hac : mycielskiAdj G a c := hs.1 ma mc hac_ne
  have hbc : mycielskiAdj G b c := hs.1 mb mc hbc_ne
  have not_tri : ∀ x y z : V, G.Adj x y → G.Adj x z → G.Adj y z → False := by
    intro x y z hxy hxz hyz
    have hxy_ne := G.ne_of_adj hxy
    have hxz_ne := G.ne_of_adj hxz
    have hyz_ne := G.ne_of_adj hyz
    refine hcf {x, y, z} ⟨?_, Finset.card_eq_three.mpr ⟨x, y, z, hxy_ne, hxz_ne, hyz_ne, rfl⟩⟩
    intro u hu v hv huv
    simp only [Finset.mem_coe, Finset.mem_insert, Finset.mem_singleton] at hu hv
    rcases hu with rfl | rfl | rfl <;> rcases hv with rfl | rfl | rfl
    all_goals first
      | exact (huv rfl).elim
      | exact hxy | exact hxy.symm
      | exact hxz | exact hxz.symm
      | exact hyz | exact hyz.symm
  rcases a with xa | (xa | ⟨⟩) <;> rcases b with xb | (xb | ⟨⟩) <;> rcases c with xc | (xc | ⟨⟩)
  · exact not_tri xa xb xc hab hac hbc
  · exact not_tri xa xb xc hab hac hbc
  · exact hac
  · exact not_tri xa xb xc hab hac hbc
  · exact hbc
  · exact hac
  · exact hab
  · exact hab
  · exact hab
  · exact not_tri xa xb xc hab hac hbc
  · exact hac
  · exact hbc
  · exact hab
  · exact hab
  · exact hab
  · exact hbc
  · exact hac
  · exact hbc
  · exact hab
  · exact hab
  · exact hab
  · exact hac
  · exact hbc
  · exact hac
  · exact hab
  · exact hab
  · exact hab

/-- If `G` is `k`-colorable, `mycielskian G` is `(k + 1)`-colorable. -/
theorem mycielskian_colorable {V : Type*} {G : SimpleGraph V} {k : ℕ}
    (hcol : G.Colorable k) : (mycielskian G).Colorable (k + 1) := by
  rcases hcol with ⟨c⟩
  refine ⟨SimpleGraph.Coloring.mk
    (fun v ↦ match v with
      | .inl x => (c x).castSucc
      | .inr (.inl x) => (c x).castSucc
      | .inr (.inr ()) => Fin.last k) ?_⟩
  intro a b hadj
  rcases a with xa | (xa | ⟨⟩) <;> rcases b with xb | (xb | ⟨⟩)
  · exact fun h ↦ c.valid hadj (Fin.castSucc_inj.mp h)
  · exact fun h ↦ c.valid hadj (Fin.castSucc_inj.mp h)
  · exact False.elim hadj
  · exact fun h ↦ c.valid hadj (Fin.castSucc_inj.mp h)
  · exact False.elim hadj
  · exact Fin.castSucc_ne_last _
  · exact False.elim hadj
  · exact (Fin.castSucc_ne_last _).symm
  · exact False.elim hadj

/-- Key chromatic growth lemma: if `mycielskian G` is `(k + 1)`-colorable, then `G` is `k`-colorable. -/
theorem colorable_of_mycielskian_colorable {V : Type*} {G : SimpleGraph V} {k : ℕ}
    (hcol : (mycielskian G).Colorable (k + 1)) : G.Colorable k := by
  rcases hcol with ⟨c⟩
  let w : V ⊕ V ⊕ Unit := .inr (.inr ())
  let cw : Fin (k + 1) := c w
  have hu_ne : ∀ x : V, c (.inr (.inl x)) ≠ cw := fun x ↦
    c.valid (show (mycielskian G).Adj (.inr (.inl x)) w from trivial)
  let Rest := {col : Fin (k + 1) // col ≠ cw}
  let recolor (x : V) : Rest :=
    if h : c (.inl x) = cw then ⟨c (.inr (.inl x)), hu_ne x⟩ else ⟨c (.inl x), h⟩
  have hvalid : ∀ {x y : V}, G.Adj x y → recolor x ≠ recolor y := by
    intro x y hxy hEq
    have hval := congrArg Subtype.val hEq
    dsimp [recolor] at hval
    split_ifs at hval with hx hy hy
    · exact c.valid (show (mycielskian G).Adj (.inl x) (.inl y) from hxy) (hx.trans hy.symm)
    · exact c.valid (show (mycielskian G).Adj (.inr (.inl x)) (.inl y) from hxy) hval
    · exact c.valid (show (mycielskian G).Adj (.inl x) (.inr (.inl y)) from hxy) hval
    · exact c.valid (show (mycielskian G).Adj (.inl x) (.inl y) from hxy) hval
  have hcard_rest : Fintype.card Rest = k := by
    rw [Fintype.card_subtype_compl, Fintype.card_fin, Fintype.card_unique]
    omega
  let eqv := Fintype.equivFin Rest
  rw [← hcard_rest]
  exact ⟨SimpleGraph.Coloring.mk (fun x ↦ eqv (recolor x))
    (fun {x y} hxy h ↦ hvalid hxy (eqv.injective h))⟩

/-- Iterated Mycielski vertex sets starting from `Fin 2`. -/
def MycielskiVerts : ℕ → Type
  | 0 => Fin 2
  | m + 1 => MycielskiVerts m ⊕ MycielskiVerts m ⊕ Unit

/-- Iterated Mycielski simple graphs starting from `M₀ = K₂` (`⊤ : SimpleGraph (Fin 2)`). -/
def mycielskiSeq : (m : ℕ) → SimpleGraph (MycielskiVerts m)
  | 0 => ⊤
  | m + 1 => mycielskian (mycielskiSeq m)

/-- Proposition 3.1(2), Unbounded Mycielskian Clique-vs-Chromatic Gap:
For every `m : ℕ`, `mycielskiSeq m` is triangle-free (`CliqueFree 3`, with an edge so `ω = 2`),
is `(m + 2)`-colorable, and is NOT `(m + 1)`-colorable (`χ(M_m) = m + 2 → ∞`). -/
theorem prop3_1_mycielski_unbounded_gap (m : ℕ) :
    (mycielskiSeq m).CliqueFree 3 ∧
      (∃ u v : MycielskiVerts m, (mycielskiSeq m).Adj u v) ∧
      (mycielskiSeq m).Colorable (m + 2) ∧
      ¬ (mycielskiSeq m).Colorable (m + 1) := by
  induction m with
  | zero =>
    change (⊤ : SimpleGraph (Fin 2)).CliqueFree 3 ∧
      (∃ u v : Fin 2, (⊤ : SimpleGraph (Fin 2)).Adj u v) ∧
      (⊤ : SimpleGraph (Fin 2)).Colorable 2 ∧
      ¬ (⊤ : SimpleGraph (Fin 2)).Colorable 1
    refine ⟨?_, ⟨0, 1, by decide⟩, SimpleGraph.colorable_of_fintype _, ?_⟩
    · intro s hs
      have hle := s.card_le_univ
      rw [hs.2, Fintype.card_fin] at hle
      omega
    · rintro ⟨c⟩
      have h01 : c 0 ≠ c 1 := c.valid (by decide)
      exact h01 (Fin.ext (by omega))
  | succ m ih =>
    rcases ih with ⟨hcf, ⟨u, v, huv⟩, hcol, hncol⟩
    refine ⟨mycielskian_cliqueFree_three hcf, ⟨.inl u, .inl v, ?_⟩,
      mycielskian_colorable hcol, fun hc ↦ hncol (colorable_of_mycielskian_colorable hc)⟩
    exact huv

end Proposition31

end AlayaFormal.Epistemic

end
