module

public import Mathlib

@[expose] public section

/-!
# Directed physical configuration task systems

The configuration includes every field affecting legality, cost, or subsequent results.
Transition costs are nonnegative real numbers; in particular no separation or positive-edge
assumption is imposed. Service catalogs below may omit configurations entirely.
-/

namespace AlayaFormal.JointExecution

universe u v

noncomputable def finiteArgmin {I : Type*} [Fintype I] [Nonempty I]
    (f : I → ℝ) : I :=
  Classical.choose (Finset.exists_min_image Finset.univ f Finset.univ_nonempty)

theorem finiteArgmin_le {I : Type*} [Fintype I] [Nonempty I]
    (f : I → ℝ) (i : I) : f (finiteArgmin f) ≤ f i :=
  (Classical.choose_spec
    (Finset.exists_min_image Finset.univ f Finset.univ_nonempty)).2 i (Finset.mem_univ i)

noncomputable def finiteMin {I : Type*} [Fintype I] [Nonempty I]
    (f : I → ℝ) : ℝ := f (finiteArgmin f)

theorem finiteMin_le {I : Type*} [Fintype I] [Nonempty I]
    (f : I → ℝ) (i : I) : finiteMin f ≤ f i := finiteArgmin_le f i

theorem le_finiteMin {I : Type*} [Fintype I] [Nonempty I]
    (f : I → ℝ) {r : ℝ} (h : ∀ i, r ≤ f i) : r ≤ finiteMin f := h _

/-- Finite atomic catalog with deterministic successors and the full-operation peak guard. -/
structure PhysicalGraph (C A : Type*) where
  precondition : C → A → Prop
  decidablePrecondition : ∀ c a, Decidable (precondition c a)
  successor : C → A → C
  cost : C → A → ℝ
  cost_nonneg : ∀ c a, 0 ≤ cost c a
  peak : C → A → ℕ
  capacity : ℕ

namespace PhysicalGraph

variable {C A : Type*} (G : PhysicalGraph C A)

def Legal (c : C) (a : A) : Prop :=
  G.precondition c a ∧ G.peak c a ≤ G.capacity

instance (c : C) (a : A) : Decidable (G.Legal c a) :=
  @instDecidableAnd (G.precondition c a) (G.peak c a ≤ G.capacity)
    (G.decidablePrecondition c a) inferInstance

/-- Every constructor carries its own legality and peak certificate. -/
inductive Path : C → C → Type _
  | nil (c : C) : Path c c
  | cons {c z : C} (a : A) (legal : G.Legal c a)
      (tail : Path (G.successor c a) z) : Path c z

namespace Path

variable {G}

def cost {c z : C} : G.Path c z → ℝ
  | .nil _ => 0
  | .cons a _ p => G.cost c a + p.cost

def vertices {c z : C} : G.Path c z → List C
  | .nil c => [c]
  | .cons _ _ p => c :: p.vertices

def steps {c z : C} : G.Path c z → List (C × A)
  | .nil _ => []
  | .cons a _ p => (c, a) :: p.steps

theorem cost_nonneg {c z : C} (p : G.Path c z) : 0 ≤ p.cost := by
  induction p with
  | nil => rfl
  | cons a _ p ih => exact add_nonneg (G.cost_nonneg _ a) ih

theorem start_mem {c z : C} (p : G.Path c z) : c ∈ p.vertices := by
  cases p <;> simp [vertices]

theorem steps_source_mem {c z : C} (p : G.Path c z) {v : C} {a : A}
    (h : (v, a) ∈ p.steps) : v ∈ p.vertices := by
  induction p with
  | nil => simp [steps] at h
  | @cons c z b hb p ih =>
    simp only [steps, List.mem_cons] at h
    rcases h with h | h
    · have : v = c := congrArg Prod.fst h
      simp [vertices, this]
    · exact List.mem_cons_of_mem _ (ih h)

theorem every_step_peak_safe {c z : C} (p : G.Path c z) {v : C} {a : A}
    (h : (v, a) ∈ p.steps) : G.precondition v a ∧ G.peak v a ≤ G.capacity := by
  induction p with
  | nil => simp [steps] at h
  | @cons c z b hb p ih =>
    simp only [steps, List.mem_cons] at h
    rcases h with h | h
    · have hv : v = c := congrArg Prod.fst h
      have ha : a = b := congrArg Prod.snd h
      subst v a
      exact hb
    · exact ih h

def append {c y z : C} : G.Path c y → G.Path y z → G.Path c z
  | .nil _, q => q
  | .cons a h p, q => .cons a h (p.append q)

theorem cost_append {c y z : C} (p : G.Path c y) (q : G.Path y z) :
    (p.append q).cost = p.cost + q.cost := by
  induction p with
  | nil => simp [append, cost]
  | cons a h p ih => simp [append, cost, ih, add_assoc]

/-- A suffix starting at any visited vertex costs no more than the original path. -/
theorem suffix_at {c z : C} (p : G.Path c z) {v : C} (hv : v ∈ p.vertices) :
    ∃ q : G.Path v z, q.cost ≤ p.cost ∧
      q.vertices.IsSuffix p.vertices := by
  induction p with
  | nil c =>
    have : v = c := by simpa [vertices] using hv
    subst v
    exact ⟨.nil c, le_rfl, ⟨[], rfl⟩⟩
  | @cons c z a ha p ih =>
    simp only [vertices, List.mem_cons] at hv
    rcases hv with rfl | hv
    · exact ⟨.cons a ha p, le_rfl, ⟨[], rfl⟩⟩
    · obtain ⟨q, hq, hs⟩ := ih hv
      refine ⟨q, hq.trans ?_, ?_⟩
      · exact le_add_of_nonneg_left (G.cost_nonneg c a)
      · exact hs.trans (by exact ⟨[c], rfl⟩)

/-- Cycle erasure preserves endpoints, never increases cost, and introduces no vertices. -/
theorem simple_reduction {c z : C} (p : G.Path c z) :
    ∃ q : G.Path c z, q.vertices.Nodup ∧ q.cost ≤ p.cost ∧
      ∀ v ∈ q.vertices, v ∈ p.vertices := by
  classical
  induction p with
  | nil c => exact ⟨.nil c, by simp [vertices], le_rfl, fun _ h => h⟩
  | @cons c z a ha p ih =>
    obtain ⟨q, hn, hc, hm⟩ := ih
    by_cases h : c ∈ q.vertices
    · obtain ⟨r, hr, hs⟩ := q.suffix_at h
      refine ⟨r, hn.sublist hs.sublist, ?_, ?_⟩
      · exact hr.trans (hc.trans (le_add_of_nonneg_left (G.cost_nonneg c a)))
      · intro v hv
        exact List.mem_cons_of_mem c (hm v (hs.sublist.subset hv))
    · refine ⟨.cons a ha q, ?_, ?_, ?_⟩
      · simpa [vertices] using (List.nodup_cons.mpr ⟨h, hn⟩)
      · exact add_le_add_right hc _
      · intro v hv
        simp only [vertices, List.mem_cons] at hv ⊢
        exact hv.imp_right (hm v)

theorem steps_nodup {c z : C} (p : G.Path c z) (h : p.vertices.Nodup) :
    p.steps.Nodup := by
  induction p with
  | nil => simp [steps]
  | @cons c z a ha p ih =>
    have hn := List.nodup_cons.mp h
    refine List.nodup_cons.mpr ⟨?_, ih hn.2⟩
    exact fun hm => hn.1 (p.steps_source_mem hm)

theorem steps_injective {c z : C} :
    Function.Injective (steps (G := G) : G.Path c z → List (C × A)) := by
  intro p
  induction p with
  | nil c =>
    intro q h
    cases q with
    | nil => rfl
    | cons a ha q => simp [steps] at h
  | @cons c z a ha p ih =>
    intro q h
    cases q with
    | nil => simp [steps] at h
    | cons b hb q =>
      have hab : a = b := by simpa [steps] using congrArg (fun l => l.head?.map Prod.snd) h
      subst b
      have hp : p.steps = q.steps := List.cons.inj h |>.2
      have he := ih hp
      subst q
      rfl

end Path

def SimplePath (c z : C) := {p : G.Path c z // p.vertices.Nodup}

instance [Finite C] [Finite A] (c z : C) : Finite (G.SimplePath c z) := by
  let : Fintype C := Fintype.ofFinite C
  let : Fintype A := Fintype.ofFinite A
  let f : G.SimplePath c z → {l : List (C × A) // l.Nodup} :=
    fun p => ⟨p.1.steps, p.1.steps_nodup p.2⟩
  apply Finite.of_injective f
  intro p q h
  apply Subtype.ext
  exact Path.steps_injective (congrArg Subtype.val h)

/-- Mutual reachability is an explicit domain contract, independent of service feasibility. -/
def StronglyConnected : Prop := ∀ c z, Nonempty (G.Path c z)

variable [Fintype C] [Fintype A]

noncomputable def shortest (connected : G.StronglyConnected) (c z : C) : G.Path c z := by
  classical
  letI : Fintype (G.SimplePath c z) := Fintype.ofFinite _
  letI : Nonempty (G.SimplePath c z) := by
    obtain ⟨p⟩ := connected c z
    obtain ⟨q, hn, _, _⟩ := p.simple_reduction
    exact ⟨⟨q, hn⟩⟩
  exact (finiteArgmin (fun p : G.SimplePath c z => p.1.cost)).1

noncomputable def distance (connected : G.StronglyConnected) (c z : C) : ℝ :=
  (G.shortest connected c z).cost

theorem shortest_is_simple (connected : G.StronglyConnected) (c z : C) :
    (G.shortest connected c z).vertices.Nodup := by
  classical
  let : Fintype (G.SimplePath c z) := Fintype.ofFinite _
  let : Nonempty (G.SimplePath c z) := by
    obtain ⟨p⟩ := connected c z
    obtain ⟨q, hn, _, _⟩ := p.simple_reduction
    exact ⟨⟨q, hn⟩⟩
  exact (finiteArgmin (fun p : G.SimplePath c z => p.1.cost)).2

theorem shortest_attained (connected : G.StronglyConnected) (c z : C) :
    ∃ p : G.Path c z, p.cost = G.distance connected c z ∧ p.vertices.Nodup :=
  ⟨G.shortest connected c z, rfl, G.shortest_is_simple connected c z⟩

theorem distance_le_path (connected : G.StronglyConnected) {c z : C} (p : G.Path c z) :
    G.distance connected c z ≤ p.cost := by
  classical
  obtain ⟨q, hn, hq, _⟩ := p.simple_reduction
  let : Fintype (G.SimplePath c z) := Fintype.ofFinite _
  let : Nonempty (G.SimplePath c z) := ⟨⟨q, hn⟩⟩
  exact (finiteArgmin_le (fun p : G.SimplePath c z => p.1.cost) ⟨q, hn⟩).trans hq

theorem distance_nonneg (connected : G.StronglyConnected) (c z : C) :
    0 ≤ G.distance connected c z := (G.shortest connected c z).cost_nonneg

theorem distance_self (connected : G.StronglyConnected) (c : C) :
    G.distance connected c c = 0 :=
  le_antisymm (G.distance_le_path connected (.nil c)) (G.distance_nonneg connected c c)

theorem distance_triangle (connected : G.StronglyConnected) (c y z : C) :
    G.distance connected c z ≤ G.distance connected c y + G.distance connected y z := by
  simpa [distance, Path.cost_append] using
    G.distance_le_path connected ((G.shortest connected c y).append (G.shortest connected y z))

end PhysicalGraph

/-- Directed pseudometric; distinct states and a single directed edge may have distance zero. -/
structure DirectedDistance (C : Type*) where
  d : C → C → ℝ
  nonneg : ∀ x y, 0 ≤ d x y
  self : ∀ x, d x x = 0
  triangle : ∀ x y z, d x z ≤ d x y + d y z

noncomputable def PhysicalGraph.directedDistance {C A : Type*} [Fintype C] [Fintype A]
    (G : PhysicalGraph C A) (h : G.StronglyConnected) : DirectedDistance C where
  d := G.distance h
  nonneg := G.distance_nonneg h
  self := G.distance_self h
  triangle := G.distance_triangle h

namespace DirectedDistance

variable {C : Type*} (d : DirectedDistance C)

def zeroSetoid : Setoid C where
  r x y := d.d x y = 0 ∧ d.d y x = 0
  iseqv := by
    refine ⟨fun x => ⟨d.self x, d.self x⟩, fun h => ⟨h.2, h.1⟩, ?_⟩
    intro x y z hxy hyz
    constructor
    · exact le_antisymm (by simpa [hxy.1, hyz.1] using d.triangle x y z) (d.nonneg x z)
    · exact le_antisymm (by simpa [hxy.2, hyz.2] using d.triangle z y x) (d.nonneg z x)

abbrev ZeroQuotient := Quotient d.zeroSetoid

noncomputable instance [Fintype C] : Fintype d.ZeroQuotient := Fintype.ofFinite _

instance [Nonempty C] : Nonempty d.ZeroQuotient :=
  Nonempty.map (Quotient.mk d.zeroSetoid) inferInstance

theorem representative_independent {x x' y y' : C}
    (hx : d.zeroSetoid x x') (hy : d.zeroSetoid y y') : d.d x y = d.d x' y' := by
  apply le_antisymm
  · have hx₁ := hx.1
    have hy₂ := hy.2
    linarith [d.triangle x x' y, d.triangle x' y' y]
  · have hx₂ := hx.2
    have hy₁ := hy.1
    linarith [d.triangle x' x y', d.triangle x y y']

def quotientDistance : d.ZeroQuotient → d.ZeroQuotient → ℝ :=
  Quotient.lift₂ d.d (fun _ _ _ _ hx hy => d.representative_independent hx hy)

@[simp] theorem quotientDistance_mk (x y : C) :
    d.quotientDistance (Quotient.mk _ x) (Quotient.mk _ y) = d.d x y := rfl

theorem quotient_nonneg (x y : d.ZeroQuotient) : 0 ≤ d.quotientDistance x y := by
  induction x using Quotient.inductionOn with | _ x =>
    induction y using Quotient.inductionOn with | _ y => exact d.nonneg x y

theorem quotient_self (x : d.ZeroQuotient) : d.quotientDistance x x = 0 := by
  induction x using Quotient.inductionOn with | _ x => exact d.self x

theorem quotient_triangle (x y z : d.ZeroQuotient) :
    d.quotientDistance x z ≤ d.quotientDistance x y + d.quotientDistance y z := by
  induction x using Quotient.inductionOn with | _ x =>
    induction y using Quotient.inductionOn with | _ y =>
      induction z using Quotient.inductionOn with | _ z => exact d.triangle x y z

def roundTrip (x y : d.ZeroQuotient) : ℝ :=
  d.quotientDistance x y + d.quotientDistance y x

theorem roundTrip_nonneg (x y : d.ZeroQuotient) : 0 ≤ d.roundTrip x y :=
  add_nonneg (d.quotient_nonneg x y) (d.quotient_nonneg y x)

theorem roundTrip_self (x : d.ZeroQuotient) : d.roundTrip x x = 0 := by
  simp [roundTrip, d.quotient_self]

theorem roundTrip_symm (x y : d.ZeroQuotient) : d.roundTrip x y = d.roundTrip y x :=
  add_comm _ _

theorem roundTrip_triangle (x y z : d.ZeroQuotient) :
    d.roundTrip x z ≤ d.roundTrip x y + d.roundTrip y z := by
  unfold roundTrip
  linarith [d.quotient_triangle x y z, d.quotient_triangle z y x]

theorem roundTrip_eq_zero_iff (x y : d.ZeroQuotient) : d.roundTrip x y = 0 ↔ x = y := by
  constructor
  · induction x using Quotient.inductionOn with | _ x =>
      induction y using Quotient.inductionOn with | _ y =>
        intro h
        apply Quotient.sound
        change d.d x y = 0 ∧ d.d y x = 0
        change d.d x y + d.d y x = 0 at h
        constructor <;> linarith [d.nonneg x y, d.nonneg y x]
  · rintro rfl
    exact d.roundTrip_self x

noncomputable def diameter [Fintype C] [Nonempty C] : ℝ :=
  -finiteMin (fun p : C × C => -d.d p.1 p.2)

theorem le_diameter [Fintype C] [Nonempty C] (x y : C) : d.d x y ≤ d.diameter := by
  have := finiteMin_le (fun p : C × C => -d.d p.1 p.2) (x, y)
  unfold diameter
  linarith

theorem diameter_nonneg [Fintype C] [Nonempty C] : 0 ≤ d.diameter := by
  obtain ⟨x⟩ := ‹Nonempty C›
  simpa [d.self] using d.le_diameter x x

theorem diameter_attained [Fintype C] [Nonempty C] : ∃ x y : C, d.d x y = d.diameter := by
  let p := finiteArgmin (fun p : C × C => -d.d p.1 p.2)
  refine ⟨p.1, p.2, ?_⟩
  simp only [diameter, finiteMin, neg_neg, p]

theorem roundTrip_le_two_diameter [Fintype C] [Nonempty C]
    (x y : d.ZeroQuotient) : d.roundTrip x y ≤ 2 * d.diameter := by
  induction x using Quotient.inductionOn with | _ x =>
    induction y using Quotient.inductionOn with | _ y =>
      change d.d x y + d.d y x ≤ 2 * d.diameter
      linarith [d.le_diameter x y, d.le_diameter y x]

theorem diameter_le [Fintype C] [Nonempty C] {B : ℝ}
    (h : ∀ x y, d.d x y ≤ B) : d.diameter ≤ B := by
  have hl : -B ≤ finiteMin (fun p : C × C => -d.d p.1 p.2) := by
    apply le_finiteMin
    intro p
    linarith [h p.1 p.2]
  unfold diameter
  linarith

def quotientDirectedDistance : DirectedDistance d.ZeroQuotient where
  d := d.quotientDistance
  nonneg := d.quotient_nonneg
  self := d.quotient_self
  triangle := d.quotient_triangle

theorem quotient_diameter_le [Fintype C] [Nonempty C] :
    d.quotientDirectedDistance.diameter ≤ d.diameter := by
  classical
  apply diameter_le
  intro x y
  induction x using Quotient.inductionOn with | _ x =>
    induction y using Quotient.inductionOn with | _ y => exact d.le_diameter x y

end DirectedDistance

/-- A finite directed move sequence, including repetitions and self-loops. -/
inductive MoveSequence (C : Type*) : C → C → Type _
  | nil (x : C) : MoveSequence C x x
  | cons (x : C) {y z : C} (tail : MoveSequence C y z) : MoveSequence C x z

namespace MoveSequence

variable {C : Type*}

def length {x z : C} : MoveSequence C x z → ℕ
  | .nil _ => 0
  | .cons _ p => p.length + 1

def vertices {x z : C} : MoveSequence C x z → List C
  | .nil x => [x]
  | .cons x p => x :: p.vertices

def weight (g : C → C → ℝ) {x z : C} : MoveSequence C x z → ℝ
  | .nil _ => 0
  | .cons x (y := y) p => g x y + p.weight g

def append {x y z : C} : MoveSequence C x y → MoveSequence C y z → MoveSequence C x z
  | .nil _, q => q
  | .cons x p, q => .cons x (p.append q)

theorem weight_append (g : C → C → ℝ) {x y z : C}
    (p : MoveSequence C x y) (q : MoveSequence C y z) :
    (p.append q).weight g = p.weight g + q.weight g := by
  induction p with
  | nil => simp [append, weight]
  | cons x p ih => simp [append, weight, ih, add_assoc]

theorem weight_add (g h : C → C → ℝ) {x z : C} (p : MoveSequence C x z) :
    p.weight (fun x y => g x y + h x y) = p.weight g + p.weight h := by
  induction p with
  | nil => simp [weight]
  | cons x p ih => simp only [weight, ih]; ring

theorem length_append {x y z : C} (p : MoveSequence C x y) (q : MoveSequence C y z) :
    (p.append q).length = p.length + q.length := by
  induction p with
  | nil => simp [append, length]
  | cons x p ih => simp [append, length, ih, Nat.add_right_comm]

theorem vertices_length {x z : C} (p : MoveSequence C x z) :
    p.vertices.length = p.length + 1 := by
  induction p with
  | nil => rfl
  | cons x p ih => simp [vertices, length, ih]

theorem prefix_suffix_at {x z : C} (p : MoveSequence C x z)
    {v : C} (hv : v ∈ p.vertices) :
    ∃ a : MoveSequence C x v, ∃ b : MoveSequence C v z,
      a.append b = p ∧ a.length ≤ p.length ∧
        a.vertices.IsPrefix p.vertices ∧ b.vertices.IsSuffix p.vertices := by
  induction p with
  | nil x =>
    have : v = x := by simpa [vertices] using hv
    subst v
    exact ⟨.nil x, .nil x, rfl, le_rfl, ⟨[], rfl⟩, ⟨[], rfl⟩⟩
  | cons x p ih =>
    simp only [vertices, List.mem_cons] at hv
    rcases hv with hv | hv
    · subst x
      exact ⟨.nil v, .cons v p, rfl, Nat.zero_le _, ⟨p.vertices, rfl⟩, ⟨[], rfl⟩⟩
    · obtain ⟨a, b, hab, hlen, hp, hs⟩ := ih hv
      refine ⟨.cons x a, b, ?_, Nat.succ_le_succ hlen, ?_, ?_⟩
      · simp only [append, hab]
      · obtain ⟨l, hl⟩ := hp
        exact ⟨l, by simp only [vertices]; rw [← hl]; rfl⟩
      · exact hs.trans ⟨[x], rfl⟩

theorem weight_nonneg (d : DirectedDistance C) {x z : C} (p : MoveSequence C x z) :
    0 ≤ p.weight d.d := by
  induction p with
  | nil => rfl
  | cons x p ih => exact add_nonneg (d.nonneg _ _) ih

theorem distance_le_weight (d : DirectedDistance C) {x z : C} (p : MoveSequence C x z) :
    d.d x z ≤ p.weight d.d := by
  induction p with
  | nil x => simp [weight, d.self]
  | @cons x y z p ih =>
    change d.d x z ≤ d.d x y + p.weight d.d
    linarith [d.triangle x y z]

def reverseWeight (d : DirectedDistance C) {x z : C} (p : MoveSequence C x z) : ℝ :=
  p.weight (fun x y => d.d y x)

/-- A closed walk of length `ℓ` has reverse cost at most `(ℓ - 1)` times its cost.
The proof shortcuts its first two edges, so it also covers repeated vertices. -/
theorem closed_reverse_bound (d : DirectedDistance C) (n : ℕ) :
    ∀ x (p : MoveSequence C x x), p.length = n →
      p.reverseWeight d ≤ ((n : ℝ) - 1) * p.weight d.d := by
  induction n with
  | zero =>
    intro x p hp
    cases p with
    | nil => simp [reverseWeight, weight]
    | cons y p => simp [length] at hp
  | succ n ih =>
    intro x p hp
    cases p with
    | nil => simp [length] at hp
    | @cons _ y _ tail =>
      cases tail with
      | nil => simp [reverseWeight, weight, d.self]
      | @cons _ z _ rest =>
        let q : MoveSequence C x x := .cons x rest
        have hq : q.length = n := by simp only [q, length] at hp ⊢; omega
        have hn : (1 : ℝ) ≤ n := by
          have : 1 ≤ n := by simp only [length] at hp; omega
          exact_mod_cast this
        have hi := ih x q hq
        have hf : q.weight d.d ≤ (MoveSequence.cons x (.cons y rest)).weight d.d := by
          simp only [q, weight]
          linarith [d.triangle x y z]
        have hmul := mul_le_mul_of_nonneg_left hf (sub_nonneg.mpr hn)
        have hr := d.triangle z x y
        have hreturn := (MoveSequence.cons y rest).distance_le_weight d
        simp only [reverseWeight, q, weight] at hi ⊢
        simp only [weight] at hreturn
        simp only [q, weight] at hmul
        push_cast
        nlinarith

def excess (d : DirectedDistance C) (k : ℝ) {x z : C} (p : MoveSequence C x z) : ℝ :=
  p.reverseWeight d - (k - 1) * p.weight d.d

theorem excess_append (d : DirectedDistance C) (k : ℝ) {x y z : C}
    (p : MoveSequence C x y) (q : MoveSequence C y z) :
    (p.append q).excess d k = p.excess d k + q.excess d k := by
  simp only [excess, reverseWeight, weight_append]
  ring

theorem closed_excess_nonpos [Fintype C] (d : DirectedDistance C) {x : C}
    (p : MoveSequence C x x) (h : p.length ≤ Fintype.card C) :
    p.excess d (Fintype.card C : ℝ) ≤ 0 := by
  have hr := closed_reverse_bound d p.length x p rfl
  have hc : (p.length : ℝ) ≤ Fintype.card C := by exact_mod_cast h
  have hf := p.weight_nonneg d
  unfold excess
  nlinarith

theorem vertices_end {x z : C} (p : MoveSequence C x z) :
    ∃ l : List C, p.vertices = l ++ [z] := by
  induction p with
  | nil x => exact ⟨[], rfl⟩
  | cons x p ih =>
    obtain ⟨l, hl⟩ := ih
    exact ⟨x :: l, by simp only [vertices, hl, List.cons_append]⟩

def SimpleCycle {x : C} (p : MoveSequence C x x) : Prop :=
  2 ≤ p.length ∧ ∃ l : List C, p.vertices = (x :: l) ++ [x] ∧ (x :: l).Nodup

/-- The cycle actually removed during peeling has distinct internal vertices and length
between two and the number of states. The one-edge self-loop is handled separately. -/
theorem simple_cycle_from_prefix [Fintype C] {x y z : C} (hne : x ≠ y)
    (q : MoveSequence C y z) (hq : q.vertices.Nodup) (a : MoveSequence C y x)
    (hp : a.vertices.IsPrefix q.vertices) :
    (MoveSequence.cons x a).SimpleCycle ∧ (MoveSequence.cons x a).length ≤ Fintype.card C := by
  have ha := hq.sublist hp.sublist
  obtain ⟨l, hl⟩ := a.vertices_end
  have hn : (x :: l).Nodup := by
    rw [hl] at ha
    exact List.nodup_append_comm.mp ha
  have hlen : 2 ≤ (MoveSequence.cons x a).length := by
    cases a with
    | nil => exact False.elim (hne rfl)
    | cons y a => simp [length]
  refine ⟨⟨hlen, l, ?_, hn⟩, ?_⟩
  · simp only [vertices, hl, List.cons_append]
  · have hp' := hp.length_le
    have hc := hq.length_le_card
    rw [a.vertices_length] at hp'
    change a.length + 1 ≤ Fintype.card C
    omega

/-- Strong-induction cycle peeling. Each removed cycle consists of a new edge followed
by a prefix of a simple path; hence it has at most `card C` edges. Self-loops have zero cost. -/
theorem peel_simple_cycles [Fintype C] (d : DirectedDistance C) (n : ℕ) :
    ∀ x z (p : MoveSequence C x z), p.length = n →
      ∃ q : MoveSequence C x z, q.vertices.Nodup ∧
        p.excess d (Fintype.card C : ℝ) ≤ q.excess d (Fintype.card C : ℝ) := by
  classical
  induction n using Nat.strong_induction_on with
  | ind n ih =>
    intro x z p hp
    cases p with
    | nil x => exact ⟨.nil x, by simp [vertices], le_rfl⟩
    | @cons x y z tail =>
      have htail : tail.length < n := by simp only [length] at hp; omega
      obtain ⟨q, hq, he⟩ := ih tail.length htail y z tail rfl
      have hcons : (MoveSequence.cons x tail).excess d (Fintype.card C : ℝ) ≤
          (MoveSequence.cons x q).excess d (Fintype.card C : ℝ) := by
        simp only [excess, reverseWeight, weight] at *
        linarith
      by_cases hx : x ∈ q.vertices
      · by_cases hxy : x = y
        · subst y
          exact ⟨q, hq, by simpa [excess, reverseWeight, weight, d.self] using hcons⟩
        · obtain ⟨a, b, hab, _, hpref, hb⟩ := q.prefix_suffix_at hx
          have hcycle := (simple_cycle_from_prefix hxy q hq a hpref).2
          have hc := closed_excess_nonpos d (.cons x a) hcycle
          have hsplit : (MoveSequence.cons x q).excess d (Fintype.card C : ℝ) =
              (MoveSequence.cons x a).excess d (Fintype.card C : ℝ) +
                b.excess d (Fintype.card C : ℝ) := by
            rw [← hab]
            exact excess_append d _ (.cons x a) b
          exact ⟨b, hq.sublist hb.sublist, by linarith⟩
      · exact ⟨.cons x q, List.nodup_cons.mpr ⟨hx, hq⟩, hcons⟩

theorem simple_reverse_le [Fintype C] [Nonempty C] (d : DirectedDistance C)
    {x z : C} (p : MoveSequence C x z) (hp : p.vertices.Nodup) :
    p.reverseWeight d ≤ (Fintype.card C - 1 : ℕ) * d.diameter := by
  have hedge : p.reverseWeight d ≤ (p.length : ℝ) * d.diameter := by
    induction p with
    | nil => simp [reverseWeight, weight, length]
    | @cons x y z p ih =>
      simp only [vertices, List.nodup_cons] at hp
      have hi := ih hp.2
      unfold reverseWeight at hi
      simp only [reverseWeight, weight, length, Nat.cast_add, Nat.cast_one]
      nlinarith [d.le_diameter y x]
  have hlen : p.length ≤ Fintype.card C - 1 := by
    have := hp.length_le_card
    rw [p.vertices_length] at this
    omega
  have hcast : (p.length : ℝ) ≤ (Fintype.card C - 1 : ℕ) := by exact_mod_cast hlen
  exact hedge.trans (mul_le_mul_of_nonneg_right hcast d.diameter_nonneg)

/-- Lemma J4.1 reverse-path estimate. No single-edge reverse/forward ratio is assumed. -/
theorem reverse_path_bound [Fintype C] [Nonempty C] (d : DirectedDistance C)
    {x z : C} (p : MoveSequence C x z) :
    p.reverseWeight d ≤ ((Fintype.card C : ℝ) - 1) * p.weight d.d +
      ((Fintype.card C : ℝ) - 1) * d.diameter := by
  obtain ⟨q, hq, he⟩ := peel_simple_cycles d p.length x z p rfl
  have hr := q.simple_reverse_le d hq
  have hF := q.weight_nonneg d
  have hk : 0 ≤ (Fintype.card C : ℝ) - 1 := by
    have hn : 1 ≤ Fintype.card C := Fintype.card_pos_iff.mpr ‹Nonempty C›
    have hr : (1 : ℝ) ≤ Fintype.card C := by exact_mod_cast hn
    linarith
  have hcast : ((Fintype.card C - 1 : ℕ) : ℝ) = (Fintype.card C : ℝ) - 1 := by
    rw [Nat.cast_sub (Fintype.card_pos_iff.mpr ‹Nonempty C›)]
    norm_num
  rw [hcast] at hr
  unfold excess at he
  nlinarith

end MoveSequence

/-- A task publishes a finite nonempty catalog. Some states can have no implementation. -/
structure ServiceTask (C : Type*) where
  Implementation : Type
  finiteImplementation : Fintype Implementation
  nonemptyImplementation : Nonempty Implementation
  location : Implementation → C
  cost : Implementation → ℝ
  cost_nonneg : ∀ i, 0 ≤ cost i

attribute [instance] ServiceTask.finiteImplementation ServiceTask.nonemptyImplementation

namespace ServiceTask

variable {C : Type*} (t : ServiceTask C)

def Feasible (c : C) : Prop := ∃ i, t.location i = c

noncomputable def serviceWitness (c : C) (h : t.Feasible c) :
    {i : t.Implementation // t.location i = c} := by
  classical
  letI : Nonempty {i : t.Implementation // t.location i = c} :=
    ⟨⟨Classical.choose h, Classical.choose_spec h⟩⟩
  exact finiteArgmin (fun i : {i : t.Implementation // t.location i = c} => t.cost i.1)

/-- Infeasibility remains a separate proposition; the unused real value there is zero. -/
noncomputable def serviceCost (c : C) : ℝ :=
  by
    classical
    exact if h : t.Feasible c then t.cost (t.serviceWitness c h).1 else 0

theorem serviceCost_le (i : t.Implementation) : t.serviceCost (t.location i) ≤ t.cost i := by
  classical
  have h : t.Feasible (t.location i) := ⟨i, rfl⟩
  rw [serviceCost, dite_eq_left h]
  let : Nonempty {j : t.Implementation // t.location j = t.location i} := ⟨⟨i, rfl⟩⟩
  exact finiteArgmin_le (fun j : {j : t.Implementation // t.location j = t.location i} => t.cost j.1) ⟨i, rfl⟩

theorem serviceCost_attained {c : C} (h : t.Feasible c) :
    ∃ i, t.location i = c ∧ t.cost i = t.serviceCost c := by
  refine ⟨(t.serviceWitness c h).1, (t.serviceWitness c h).2, ?_⟩
  simp [serviceCost, h]

theorem serviceCost_nonneg (c : C) : 0 ≤ t.serviceCost c := by
  classical
  unfold serviceCost
  split
  · exact t.cost_nonneg _
  · rfl

/-- An extended-valued public interface; missing catalog entries mean infeasible, not free. -/
noncomputable def extendedCost (c : C) : WithTop ℝ :=
  by
    classical
    exact if t.Feasible c then (t.serviceCost c : WithTop ℝ) else ⊤

end ServiceTask

/-- A catalog implementation is a certified returning operation sequence plus its service fee.
The fee's own operation has the recorded peak, and the sequence returns to the sampled state. -/
structure PhysicalTask {C A : Type*} (G : PhysicalGraph C A) extends ServiceTask C where
  implementationPath : ∀ i, G.Path (location i) (location i)
  fee : Implementation → ℝ
  fee_nonneg : ∀ i, 0 ≤ fee i
  peak : Implementation → ℕ
  peak_safe : ∀ i, peak i ≤ G.capacity
  cost_exact : ∀ i, cost i = (implementationPath i).cost + fee i

namespace PhysicalExecution

variable {C : Type u} {A : Type v} (G : PhysicalGraph C A)

/-- Complete alternating execution: transitions followed by actual catalog implementations.
The returning implementation stored in each `PhysicalTask` makes the next segment composable. -/
inductive Trajectory : List (PhysicalTask G) → C → C → Type _
  | nil (c : C) : Trajectory [] c c
  | cons {t : PhysicalTask G} {ts : List (PhysicalTask G)} {c z : C}
      (i : t.Implementation) (move : G.Path c (t.location i))
      (rest : Trajectory ts (t.location i) z) : Trajectory (t :: ts) c z

namespace Trajectory

variable {G}

def cost {ts : List (PhysicalTask G)} {c z : C} : Trajectory G ts c z → ℝ
  | .nil _ => 0
  | .cons (t := t) i move rest => move.cost + t.cost i + rest.cost

def flatten {ts : List (PhysicalTask G)} {c z : C} :
    Trajectory G ts c z → G.Path c z
  | .nil c => .nil c
  | .cons (t := t) i move rest =>
      move.append ((t.implementationPath i).append rest.flatten)

theorem cost_nonneg {ts : List (PhysicalTask G)} {c z : C}
    (e : Trajectory G ts c z) : 0 ≤ e.cost := by
  induction e with
  | nil => rfl
  | @cons t ts c z i move rest ih =>
    exact add_nonneg (add_nonneg move.cost_nonneg (t.cost_nonneg i)) ih

end Trajectory

/-- Exactly the finite feasible configuration sequences in the right side of (8.6b). -/
def Configurations : List (PhysicalTask G) → Type u
  | [] => PUnit
  | t :: ts => {c : C // t.Feasible c} × Configurations ts

noncomputable instance [Fintype C] (ts : List (PhysicalTask G)) : Fintype (Configurations G ts) := by
  classical
  induction ts with
  | nil => exact inferInstanceAs (Fintype PUnit)
  | cons t ts ih =>
    letI := ih
    exact inferInstanceAs (Fintype ({c : C // t.Feasible c} × Configurations G ts))

instance (ts : List (PhysicalTask G)) : Nonempty (Configurations G ts) := by
  induction ts with
  | nil => exact ⟨PUnit.unit⟩
  | cons t ts ih =>
    obtain ⟨i⟩ := t.nonemptyImplementation
    obtain ⟨p⟩ := ih
    exact ⟨(⟨t.location i, i, rfl⟩, p)⟩

noncomputable def configurationCost (d : C → C → ℝ) :
    (ts : List (PhysicalTask G)) → C → Configurations G ts → ℝ
  | [], _, _ => 0
  | t :: ts, c, (x, rest) =>
      d c x.1 + t.serviceCost x.1 + configurationCost d ts x.1 rest

variable {G}

def Trajectory.sample {ts : List (PhysicalTask G)} {c z : C} :
    Trajectory G ts c z → Configurations G ts
  | .nil _ => PUnit.unit
  | .cons (t := t) i _ rest => (⟨t.location i, i, rfl⟩, rest.sample)

variable (G)

variable [Fintype C] [Fintype A] (connected : G.StronglyConnected)

theorem sampling_lower_bound {ts : List (PhysicalTask G)} {c z : C}
    (e : Trajectory G ts c z) :
    configurationCost G (G.distance connected) ts c e.sample ≤ e.cost := by
  induction e with
  | nil => rfl
  | @cons t ts c z i move rest ih =>
    exact add_le_add
      (add_le_add (G.distance_le_path connected move) (t.serviceCost_le i)) ih

/-- Every feasible configuration sequence has an exact path-and-service realization. -/
theorem realize (ts : List (PhysicalTask G)) (c : C) (p : Configurations G ts) :
    ∃ z, ∃ e : Trajectory G ts c z,
      e.cost = configurationCost G (G.distance connected) ts c p := by
  induction ts generalizing c with
  | nil => exact ⟨c, .nil c, rfl⟩
  | cons t ts ih =>
    obtain ⟨x, rest⟩ := p
    obtain ⟨i, hi, hc⟩ := t.serviceCost_attained x.2
    obtain ⟨z, e, he⟩ := ih (t.location i) rest
    refine ⟨z, .cons i (G.shortest connected c (t.location i)) e, ?_⟩
    change G.distance connected c (t.location i) + t.cost i + e.cost =
      G.distance connected c x.1 + t.serviceCost x.1 +
        configurationCost G (G.distance connected) ts x.1 rest
    rw [he, hc, hi]

def physicalCosts (ts : List (PhysicalTask G)) (c : C) : Set ℝ :=
  {r | ∃ z, ∃ e : Trajectory G ts c z, e.cost = r}

noncomputable def physicalOpt (ts : List (PhysicalTask G)) (c : C) : ℝ :=
  sInf (physicalCosts G ts c)

/-- Theorem J2: physical optimization equals the finite minimum in Eq. (8.6b).
The feasible-sequence formulation is equivalent to assigning `⊤` at omitted service states. -/
theorem thmJ2_physical_exec_eq_task_system (ts : List (PhysicalTask G)) (c : C) :
    physicalOpt G ts c =
      finiteMin (configurationCost G (G.distance connected) ts c) := by
  classical
  let p := finiteArgmin (configurationCost G (G.distance connected) ts c)
  obtain ⟨z, e, he⟩ := realize G connected ts c p
  have hb : BddBelow (physicalCosts G ts c) := by
    refine ⟨0, ?_⟩
    rintro r ⟨y, q, rfl⟩
    exact q.cost_nonneg
  have hn : (physicalCosts G ts c).Nonempty := ⟨e.cost, z, e, rfl⟩
  apply le_antisymm
  · exact (csInf_le hb (show e.cost ∈ physicalCosts G ts c from ⟨z, e, rfl⟩)).trans
      (le_of_eq he)
  · apply le_csInf hn
    rintro r ⟨y, q, rfl⟩
    exact (finiteMin_le _ q.sample).trans (sampling_lower_bound G connected q)

end PhysicalExecution

/-- Implementation sequences are finite, including when different tasks have different catalogs. -/
def CatalogPlan {C : Type*} (tasks : ℕ → ServiceTask C) : ℕ → Type
  | 0 => PUnit
  | n + 1 => CatalogPlan tasks n × (tasks n).Implementation

namespace CatalogPlan

variable {C : Type*} (tasks : ℕ → ServiceTask C)

instance (n : ℕ) : Fintype (CatalogPlan tasks n) := by
  induction n with
  | zero => exact inferInstanceAs (Fintype PUnit)
  | succ n ih =>
    letI := ih
    exact inferInstanceAs (Fintype (CatalogPlan tasks n × (tasks n).Implementation))

instance (n : ℕ) : Nonempty (CatalogPlan tasks n) := by
  induction n with
  | zero => exact ⟨PUnit.unit⟩
  | succ n ih =>
    let := ih
    exact inferInstanceAs (Nonempty (CatalogPlan tasks n × (tasks n).Implementation))

variable {tasks}

def endpoint (initial : C) : {n : ℕ} → CatalogPlan tasks n → C
  | 0, _ => initial
  | n + 1, (_, i) => (tasks n).location i

def cost (d : C → C → ℝ) (initial : C) : {n : ℕ} → CatalogPlan tasks n → ℝ
  | 0, _ => 0
  | n + 1, (p, i) => p.cost d initial + d (p.endpoint initial) ((tasks n).location i) + (tasks n).cost i

def serviceSum : {n : ℕ} → CatalogPlan tasks n → ℝ
  | 0, _ => 0
  | n + 1, (p, i) => p.serviceSum + (tasks n).cost i

def moves (initial : C) : {n : ℕ} → (p : CatalogPlan tasks n) →
    MoveSequence C initial (p.endpoint initial)
  | 0, _ => .nil initial
  | n + 1, (p, i) => (p.moves initial).append (.cons (p.endpoint initial) (.nil ((tasks n).location i)))

theorem cost_decomposition (d : C → C → ℝ) (initial : C) {n : ℕ} (p : CatalogPlan tasks n) :
    p.cost d initial = (p.moves initial).weight d + p.serviceSum := by
  induction n with
  | zero => simp [cost, moves, MoveSequence.weight, serviceSum]
  | succ n ih =>
    obtain ⟨p, i⟩ := p
    simp only [cost, moves, MoveSequence.weight_append, MoveSequence.weight,
      serviceSum, ih]
    ring

theorem serviceSum_nonneg {n : ℕ} (p : CatalogPlan tasks n) : 0 ≤ p.serviceSum := by
  induction n with
  | zero => rfl
  | succ n ih =>
    obtain ⟨p, i⟩ := p
    exact add_nonneg (ih p) ((tasks n).cost_nonneg i)

theorem cost_nonneg (d : DirectedDistance C) (initial : C) {n : ℕ} (p : CatalogPlan tasks n) :
    0 ≤ p.cost d.d initial := by
  rw [cost_decomposition]
  exact add_nonneg ((p.moves initial).weight_nonneg d) p.serviceSum_nonneg

theorem cost_mono {d m : C → C → ℝ} (h : ∀ x y, d x y ≤ m x y)
    (initial : C) {n : ℕ} (p : CatalogPlan tasks n) : p.cost d initial ≤ p.cost m initial := by
  induction n with
  | zero => rfl
  | succ n ih =>
    obtain ⟨p, i⟩ := p
    simp only [cost]
    linarith [ih p, h (p.endpoint initial) ((tasks n).location i)]

theorem positive_floor (d : DirectedDistance C) (initial : C) {σ : ℝ}
    (floor : ∀ n i, σ ≤ (tasks n).cost i) {T : ℕ} (p : CatalogPlan tasks T) :
    σ * T ≤ p.cost d.d initial := by
  induction T with
  | zero => simp [cost]
  | succ n ih =>
    obtain ⟨p, i⟩ := p
    have hi := ih p
    simp only [cost, Nat.cast_add, Nat.cast_one]
    linarith [floor n i, d.nonneg (p.endpoint initial) ((tasks n).location i)]

end CatalogPlan

/-- A finite strict metric, kept separate from the directed physical distance. -/
structure ServiceMetric (C : Type*) extends DirectedDistance C where
  symmetric : ∀ x y, d x y = d y x
  separated : ∀ x y, d x y = 0 ↔ x = y

def DirectedDistance.quotientMetric {C : Type*} (d : DirectedDistance C) :
    ServiceMetric d.ZeroQuotient where
  d := d.roundTrip
  nonneg := d.roundTrip_nonneg
  self := d.roundTrip_self
  triangle := d.roundTrip_triangle
  symmetric := d.roundTrip_symm
  separated := d.roundTrip_eq_zero_iff

namespace ServiceMetric

variable {C : Type*} (m : ServiceMetric C)

def Lipschitz (w : C → ℝ) : Prop := ∀ x z, w x ≤ w z + m.d z x

noncomputable def update (w : C → ℝ) (t : ServiceTask C) (x : C) : ℝ :=
  finiteMin (fun i : t.Implementation => w (t.location i) + t.cost i + m.d (t.location i) x)

/-- Selection is over the original service implementations, before the terminal closure. -/
noncomputable def supportChoice (w : C → ℝ) (t : ServiceTask C) (previous : C) :
    t.Implementation :=
  finiteArgmin (fun i : t.Implementation =>
    w (t.location i) + t.cost i + m.d (t.location i) previous)

theorem update_le (w : C → ℝ) (t : ServiceTask C) (x : C) (i : t.Implementation) :
    m.update w t x ≤ w (t.location i) + t.cost i + m.d (t.location i) x := finiteMin_le _ i

theorem update_lipschitz (w : C → ℝ) (t : ServiceTask C) : m.Lipschitz (m.update w t) := by
  intro x z
  let i := m.supportChoice w t z
  have h := m.update_le w t x i
  have hz : m.update w t z = w (t.location i) + t.cost i + m.d (t.location i) z := rfl
  linarith [m.triangle (t.location i) z x]

theorem update_monotone {w : C → ℝ} (hw : m.Lipschitz w) (t : ServiceTask C) (x : C) :
    w x ≤ m.update w t x := by
  apply le_finiteMin
  intro i
  linarith [hw x (t.location i), t.cost_nonneg i]

theorem support_identities (w : C → ℝ) (t : ServiceTask C) (previous : C) :
    let i := m.supportChoice w t previous
    m.update w t (t.location i) = w (t.location i) + t.cost i ∧
      m.update w t previous = m.update w t (t.location i) + m.d (t.location i) previous := by
  let i := m.supportChoice w t previous
  have hchosen : ∀ j, w (t.location i) + t.cost i + m.d (t.location i) previous ≤
      w (t.location j) + t.cost j + m.d (t.location j) previous := by
    intro j
    exact finiteArgmin_le
      (fun j : t.Implementation => w (t.location j) + t.cost j + m.d (t.location j) previous) j
  have hsupport : m.update w t (t.location i) = w (t.location i) + t.cost i := by
    apply le_antisymm
    · simpa [m.self] using m.update_le w t (t.location i) i
    · apply le_finiteMin
      intro j
      linarith [hchosen j, m.triangle (t.location j) (t.location i) previous]
  refine ⟨hsupport, ?_⟩
  change w (t.location i) + t.cost i + m.d (t.location i) previous = _
  rw [hsupport]

theorem support_cost_minimal (w : C → ℝ) (t : ServiceTask C) (previous : C) :
    let i := m.supportChoice w t previous
    t.cost i = t.serviceCost (t.location i) := by
  let i := m.supportChoice w t previous
  obtain ⟨j, hj, hc⟩ := t.serviceCost_attained (show t.Feasible (t.location i) from ⟨i, rfl⟩)
  have h := finiteArgmin_le
    (fun j : t.Implementation => w (t.location j) + t.cost j + m.d (t.location j) previous) j
  change w (t.location i) + t.cost i + m.d (t.location i) previous ≤ _ at h
  rw [hj, hc] at h
  exact le_antisymm (by linarith) (t.serviceCost_le i)

theorem potential_step (w : C → ℝ) (t : ServiceTask C) (previous : C) :
    let i := m.supportChoice w t previous
    (m.d previous (t.location i) + t.cost i) +
        m.update w t (t.location i) - w previous =
      (m.update w t previous - w previous) +
        (m.update w t (t.location i) - w (t.location i)) := by
  obtain ⟨h₁, h₂⟩ := m.support_identities w t previous
  dsimp only at h₁ h₂ ⊢
  rw [m.symmetric previous]
  linarith

variable [Fintype C]

/-- Both increments are individually bounded by the total, including coincident states. -/
theorem potential_step_bound {w : C → ℝ} (hw : m.Lipschitz w)
    (t : ServiceTask C) (previous : C) :
    let i := m.supportChoice w t previous
    (m.d previous (t.location i) + t.cost i) + m.update w t (t.location i) - w previous ≤
      2 * ∑ x : C, (m.update w t x - w x) := by
  dsimp only
  rw [m.potential_step]
  have hn : ∀ x ∈ (Finset.univ : Finset C), 0 ≤ m.update w t x - w x :=
    fun x _ => sub_nonneg.mpr (m.update_monotone hw t x)
  have h₁ := Finset.single_le_sum hn (Finset.mem_univ previous)
  have h₂ := Finset.single_le_sum hn
    (Finset.mem_univ (t.location (m.supportChoice w t previous)))
  linarith

noncomputable def work (initial : C) (tasks : ℕ → ServiceTask C) : ℕ → C → ℝ
  | 0 => m.d initial
  | n + 1 => m.update (work initial tasks n) (tasks n)

noncomputable def state (initial : C) (tasks : ℕ → ServiceTask C) : ℕ → C
  | 0 => initial
  | n + 1 => (tasks n).location
      (m.supportChoice (m.work initial tasks n) (tasks n) (state initial tasks n))

noncomputable def stepCost (initial : C) (tasks : ℕ → ServiceTask C) (n : ℕ) : ℝ :=
  m.d (m.state initial tasks n) (m.state initial tasks (n + 1)) +
    (tasks n).cost (m.supportChoice (m.work initial tasks n) (tasks n)
      (m.state initial tasks n))

noncomputable def algorithmCost (initial : C) (tasks : ℕ → ServiceTask C) (T : ℕ) : ℝ :=
  ∑ n ∈ Finset.range T, m.stepCost initial tasks n

noncomputable def algorithmPlan (initial : C) (tasks : ℕ → ServiceTask C) :
    (T : ℕ) → CatalogPlan tasks T
  | 0 => PUnit.unit
  | n + 1 => (algorithmPlan initial tasks n,
      m.supportChoice (m.work initial tasks n) (tasks n) (m.state initial tasks n))

omit [Fintype C] in
theorem algorithmPlan_endpoint (initial : C) (tasks : ℕ → ServiceTask C) (T : ℕ) :
    (m.algorithmPlan initial tasks T).endpoint initial = m.state initial tasks T := by
  cases T <;> rfl

omit [Fintype C] in
theorem algorithmPlan_cost (initial : C) (tasks : ℕ → ServiceTask C) (T : ℕ) :
    (m.algorithmPlan initial tasks T).cost m.d initial = m.algorithmCost initial tasks T := by
  induction T with
  | zero => simp [CatalogPlan.cost, algorithmCost]
  | succ n ih =>
    simp only [algorithmPlan, CatalogPlan.cost, algorithmPlan_endpoint, ih,
      algorithmCost, Finset.sum_range_succ, stepCost, state]
    ring

omit [Fintype C] in
theorem work_lipschitz (initial : C) (tasks : ℕ → ServiceTask C) (n : ℕ) :
    m.Lipschitz (m.work initial tasks n) := by
  cases n with
  | zero => exact fun x z => m.triangle initial z x
  | succ n => exact m.update_lipschitz _ _

omit [Fintype C] in
theorem work_monotone (initial : C) (tasks : ℕ → ServiceTask C) (n : ℕ) (x : C) :
    m.work initial tasks n x ≤ m.work initial tasks (n + 1) x :=
  m.update_monotone (m.work_lipschitz initial tasks n) (tasks n) x

omit [Fintype C] in
theorem work_nonneg (initial : C) (tasks : ℕ → ServiceTask C) (n : ℕ) (x : C) :
    0 ≤ m.work initial tasks n x := by
  induction n with
  | zero => exact m.nonneg initial x
  | succ n ih => exact ih.trans (m.work_monotone initial tasks n x)

omit [Fintype C] in
/-- Dynamic-programming semantics: the work function is the exact finite offline minimum,
including the final relocation to `x`. -/
theorem work_eq_plan_min (initial : C) (tasks : ℕ → ServiceTask C) (n : ℕ) (x : C) :
    m.work initial tasks n x =
      finiteMin (fun p : CatalogPlan tasks n => p.cost m.d initial + m.d (p.endpoint initial) x) := by
  induction n generalizing x with
  | zero =>
    simp only [work, CatalogPlan.cost, CatalogPlan.endpoint, zero_add]
    apply le_antisymm
    · exact le_finiteMin _ (fun _ => le_rfl)
    · exact finiteMin_le _ PUnit.unit
  | succ n ih =>
    apply le_antisymm
    · apply le_finiteMin
      rintro ⟨p, i⟩
      have hu := m.update_le (m.work initial tasks n) (tasks n) x i
      have hp := finiteMin_le
        (fun p : CatalogPlan tasks n =>
          p.cost m.d initial + m.d (p.endpoint initial) ((tasks n).location i)) p
      rw [← ih ((tasks n).location i)] at hp
      change m.update (m.work initial tasks n) (tasks n) x ≤
        p.cost m.d initial + m.d (p.endpoint initial) ((tasks n).location i) +
          (tasks n).cost i + m.d ((tasks n).location i) x
      linarith
    · let i := m.supportChoice (m.work initial tasks n) (tasks n) x
      let p := finiteArgmin (fun p : CatalogPlan tasks n =>
        p.cost m.d initial + m.d (p.endpoint initial) ((tasks n).location i))
      have hp : p.cost m.d initial + m.d (p.endpoint initial) ((tasks n).location i) =
          m.work initial tasks n ((tasks n).location i) := (ih _).symm
      have hc := finiteMin_le
        (fun p : CatalogPlan tasks (n + 1) =>
          p.cost m.d initial + m.d (p.endpoint initial) x) (p, i)
      change _ ≤ p.cost m.d initial + m.d (p.endpoint initial) ((tasks n).location i) +
        (tasks n).cost i + m.d ((tasks n).location i) x at hc
      rw [hp] at hc
      exact hc

theorem potential_telescoping (initial : C) (tasks : ℕ → ServiceTask C) (T : ℕ) :
    m.algorithmCost initial tasks T +
      m.work initial tasks T (m.state initial tasks T) ≤
        2 * ∑ x : C, (m.work initial tasks T x - m.work initial tasks 0 x) := by
  induction T with
  | zero => simp [algorithmCost, work, state, m.self]
  | succ n ih =>
    have hs := m.potential_step_bound (m.work_lipschitz initial tasks n)
      (tasks n) (m.state initial tasks n)
    change m.stepCost initial tasks n +
      m.work initial tasks (n + 1) (m.state initial tasks (n + 1)) -
        m.work initial tasks n (m.state initial tasks n) ≤
          2 * ∑ x : C, (m.work initial tasks (n + 1) x - m.work initial tasks n x) at hs
    have hsum : (∑ x : C, (m.work initial tasks (n + 1) x - m.work initial tasks 0 x)) =
        (∑ x : C, (m.work initial tasks n x - m.work initial tasks 0 x)) +
          ∑ x : C, (m.work initial tasks (n + 1) x - m.work initial tasks n x) := by
      rw [← Finset.sum_add_distrib]
      apply Finset.sum_congr rfl
      intro x _
      ring
    rw [hsum]
    simp only [algorithmCost, Finset.sum_range_succ] at *
    linarith

variable [Nonempty C]

theorem min_work_eq_opt (initial : C) (tasks : ℕ → ServiceTask C) (T : ℕ) :
    finiteMin (m.work initial tasks T) =
      finiteMin (fun p : CatalogPlan tasks T => p.cost m.d initial) := by
  apply le_antisymm
  · let p := finiteArgmin (fun p : CatalogPlan tasks T => p.cost m.d initial)
    have h₁ := finiteMin_le (m.work initial tasks T) (p.endpoint initial)
    have h₂ := finiteMin_le
      (fun q : CatalogPlan tasks T => q.cost m.d initial + m.d (q.endpoint initial) (p.endpoint initial)) p
    rw [← m.work_eq_plan_min] at h₂
    simp only [m.self, add_zero] at h₂
    exact h₁.trans h₂
  · apply le_finiteMin
    intro x
    rw [m.work_eq_plan_min]
    apply le_finiteMin
    intro p
    exact (finiteMin_le _ p).trans (le_add_of_nonneg_right (m.nonneg _ _))

/-- The sharp finite-state sum bound counts the minimizing state only once. -/
theorem sum_work_bound (initial : C) (tasks : ℕ → ServiceTask C) (T : ℕ) :
    (∑ x : C, m.work initial tasks T x) ≤
      (Fintype.card C : ℝ) * finiteMin (m.work initial tasks T) +
        ((Fintype.card C : ℝ) - 1) * m.toDirectedDistance.diameter := by
  classical
  let w := m.work initial tasks T
  let z := finiteArgmin w
  have hw : w z = finiteMin w := rfl
  have hpoint : ∀ x, w x ≤ finiteMin w + m.toDirectedDistance.diameter := by
    intro x
    have hl : w x ≤ w z + m.d z x := m.work_lipschitz initial tasks T x z
    rw [hw] at hl
    linarith [m.toDirectedDistance.le_diameter z x]
  have hsum := Finset.sum_le_sum
    (s := (Finset.univ : Finset C).erase z) (fun x _ => hpoint x)
  have hcard : ((Finset.univ.erase z : Finset C).card : ℝ) = (Fintype.card C : ℝ) - 1 := by
    rw [Finset.card_erase_of_mem (Finset.mem_univ z), Finset.card_univ,
      Nat.cast_sub (Fintype.card_pos_iff.mpr ‹Nonempty C›)]
    norm_num
  rw [Finset.sum_const, nsmul_eq_mul, hcard] at hsum
  have he := Finset.sum_erase_add (Finset.univ : Finset C) w (Finset.mem_univ z)
  dsimp only [w] at *
  rw [hw] at he
  nlinarith

/-- Metric WFA competitive estimate, including the singleton case. -/
theorem metric_competitive_bound (initial : C) (tasks : ℕ → ServiceTask C) (T : ℕ) :
    m.algorithmCost initial tasks T ≤
      (2 * (Fintype.card C : ℝ) - 1) * finiteMin (m.work initial tasks T) +
        2 * ((Fintype.card C : ℝ) - 1) * m.toDirectedDistance.diameter := by
  have ht := m.potential_telescoping initial tasks T
  have hs := m.sum_work_bound initial tasks T
  have hp := finiteMin_le (m.work initial tasks T) (m.state initial tasks T)
  have hzero : 0 ≤ ∑ x : C, m.work initial tasks 0 x :=
    Finset.sum_nonneg (fun x _ => m.work_nonneg initial tasks 0 x)
  rw [Finset.sum_sub_distrib] at ht
  nlinarith

noncomputable def normalized (_ : ServiceMetric C) (w : C → ℝ) (x : C) : ℝ := w x - finiteMin w

theorem normalized_bounds {w : C → ℝ} (hw : m.Lipschitz w) (x : C) :
    0 ≤ m.normalized w x ∧ m.normalized w x ≤ m.toDirectedDistance.diameter := by
  constructor
  · exact sub_nonneg.mpr (finiteMin_le w x)
  · have h := hw x (finiteArgmin w)
    have hd := m.toDirectedDistance.le_diameter (finiteArgmin w) x
    unfold normalized finiteMin
    linarith

theorem normalization_preserves_argmin (w : C → ℝ) (t : ServiceTask C) (previous : C)
    (i : t.Implementation) :
    (∀ j, w (t.location i) + t.cost i + m.d (t.location i) previous ≤
      w (t.location j) + t.cost j + m.d (t.location j) previous) ↔
    (∀ j, m.normalized w (t.location i) + t.cost i + m.d (t.location i) previous ≤
      m.normalized w (t.location j) + t.cost j + m.d (t.location j) previous) := by
  unfold normalized
  constructor <;> intro h j <;> linarith [h j]

theorem normalized_register_bound {w : C → ℝ} (hw : m.Lipschitz w)
    (t : ServiceTask C) {Q : ℝ} (hQ : ∀ i, t.cost i ≤ Q)
    (i : t.Implementation) (x : C) :
    0 ≤ m.normalized w (t.location i) + t.cost i + m.d (t.location i) x ∧
      m.normalized w (t.location i) + t.cost i + m.d (t.location i) x ≤
        Q + 2 * m.toDirectedDistance.diameter := by
  have hv := m.normalized_bounds hw (t.location i)
  constructor
  · linarith [t.cost_nonneg i, m.nonneg (t.location i) x]
  · linarith [hQ i, m.toDirectedDistance.le_diameter (t.location i) x]

end ServiceMetric

/-- Fixed-precision arithmetic is an integer lattice, rather than a stream-length bound. -/
def OnGrid (η r : ℝ) : Prop := ∃ z : ℤ, r = η * z

namespace OnGrid

theorem add {η x y : ℝ} (hx : OnGrid η x) (hy : OnGrid η y) : OnGrid η (x + y) := by
  obtain ⟨a, rfl⟩ := hx
  obtain ⟨b, rfl⟩ := hy
  refine ⟨a + b, ?_⟩
  push_cast
  ring

theorem sub {η x y : ℝ} (hx : OnGrid η x) (hy : OnGrid η y) : OnGrid η (x - y) := by
  obtain ⟨a, rfl⟩ := hx
  obtain ⟨b, rfl⟩ := hy
  refine ⟨a - b, ?_⟩
  push_cast
  ring

theorem finiteMin {I : Type*} [Fintype I] [Nonempty I] {η : ℝ} (f : I → ℝ)
    (h : ∀ i, OnGrid η (f i)) : OnGrid η (JointExecution.finiteMin f) := h _

end OnGrid

namespace ServiceMetric

variable {C : Type*} [Fintype C] [Nonempty C] (m : ServiceMetric C)

omit [Fintype C] [Nonempty C] in
theorem work_on_grid (initial : C) (tasks : ℕ → ServiceTask C) {η : ℝ}
    (hm : ∀ x y, OnGrid η (m.d x y))
    (hf : ∀ n i, OnGrid η ((tasks n).cost i)) (T : ℕ) (x : C) :
    OnGrid η (m.work initial tasks T x) := by
  induction T generalizing x with
  | zero => exact hm initial x
  | succ n ih =>
    change OnGrid η (finiteMin (fun i : (tasks n).Implementation =>
      m.work initial tasks n ((tasks n).location i) + (tasks n).cost i +
        m.d ((tasks n).location i) x))
    apply OnGrid.finiteMin
    intro i
    exact ((ih _).add (hf n i)).add (hm _ _)

theorem normalized_on_grid (w : C → ℝ) {η : ℝ} (hw : ∀ x, OnGrid η (w x)) (x : C) :
    OnGrid η (m.normalized w x) := (hw x).sub (OnGrid.finiteMin w hw)

/-- The temporary register is a nonnegative integer multiple of `η`, with a uniform
value bound `Q + 2D_m`; the corresponding integer index is bounded by that value over `η`. -/
theorem integer_register_bound {w : C → ℝ} (hw : m.Lipschitz w)
    (t : ServiceTask C) {η Q : ℝ} (hη : 0 < η)
    (hQ : ∀ i, t.cost i ≤ Q) (hg : ∀ x, OnGrid η (w x))
    (hf : ∀ i, OnGrid η (t.cost i)) (hm : ∀ x y, OnGrid η (m.d x y))
    (i : t.Implementation) (x : C) :
    ∃ n : ℕ,
      m.normalized w (t.location i) + t.cost i + m.d (t.location i) x = η * n ∧
        (n : ℝ) ≤ (Q + 2 * m.toDirectedDistance.diameter) / η := by
  have hb := m.normalized_register_bound hw t hQ i x
  have hgrid := ((m.normalized_on_grid w hg (t.location i)).add (hf i)).add (hm (t.location i) x)
  obtain ⟨z, hz⟩ := hgrid
  have hzr : (0 : ℝ) ≤ z := by
    rw [hz] at hb
    nlinarith [hb.1]
  have hzi : (0 : ℤ) ≤ z := by exact_mod_cast hzr
  have he : (z.toNat : ℝ) = (z : ℝ) := by exact_mod_cast Int.toNat_of_nonneg hzi
  refine ⟨z.toNat, ?_, ?_⟩
  · rw [he]
    exact hz
  · apply (le_div_iff₀ hη).mpr
    rw [he]
    rw [hz] at hb
    nlinarith [hb.2]

end ServiceMetric

/-- Data and control share the stated total capacity; the comparator's data domain is fixed. -/
theorem control_data_peak_guard {data control total dataPeak controlPeak : ℕ}
    (reserve : data + control ≤ total) (hd : dataPeak ≤ data) (hc : controlPeak ≤ control) :
    dataPeak + controlPeak ≤ total := by omega

namespace DirectedDistance

variable {C : Type*} [Fintype C] [Nonempty C] (d : DirectedDistance C)

theorem roundTrip_diameter_le : d.quotientMetric.toDirectedDistance.diameter ≤ 2 * d.diameter := by
  classical
  exact diameter_le _ d.roundTrip_le_two_diameter

theorem plan_roundTrip_bound (initial : d.ZeroQuotient)
    (tasks : ℕ → ServiceTask d.ZeroQuotient) {T : ℕ} (p : CatalogPlan tasks T) :
    p.cost d.quotientMetric.d initial ≤
      (Fintype.card d.ZeroQuotient : ℝ) * p.cost d.quotientDistance initial +
        ((Fintype.card d.ZeroQuotient : ℝ) - 1) * d.diameter := by
  classical
  let q := p.moves initial
  let δ := d.quotientDirectedDistance
  have hr := q.reverse_path_bound δ
  have hD := d.quotient_diameter_le
  have hk : 0 ≤ (Fintype.card d.ZeroQuotient : ℝ) - 1 := by
    have hn : 1 ≤ Fintype.card d.ZeroQuotient := Fintype.card_pos_iff.mpr inferInstance
    have hn' : (1 : ℝ) ≤ Fintype.card d.ZeroQuotient := by exact_mod_cast hn
    linarith
  have hservice := p.serviceSum_nonneg
  have hd := p.cost_decomposition d.quotientDistance initial
  have hm : p.cost d.quotientMetric.d initial =
      q.weight δ.d + q.reverseWeight δ + p.serviceSum := by
    rw [CatalogPlan.cost_decomposition]
    change (p.moves initial).weight
      (fun x y => d.quotientDistance x y + d.quotientDistance y x) + p.serviceSum = _
    rw [MoveSequence.weight_add]
    rfl
  have hmul := mul_le_mul_of_nonneg_left hD hk
  rw [hm]
  change p.cost d.quotientDistance initial = q.weight δ.d + p.serviceSum at hd
  nlinarith

/-- Lemma J4.1, Eq. (8.6c), together with strictness of the quotient metric. -/
theorem lemJ4_1_zero_quotient_and_reverse_path_bound (initial : d.ZeroQuotient)
    (tasks : ℕ → ServiceTask d.ZeroQuotient) (T : ℕ) :
    (∀ x y : d.ZeroQuotient, d.roundTrip x y = 0 ↔ x = y) ∧
      (∀ x z (p : MoveSequence d.ZeroQuotient x z),
        p.reverseWeight d.quotientDirectedDistance ≤
          ((Fintype.card d.ZeroQuotient : ℝ) - 1) * p.weight d.quotientDistance +
            ((Fintype.card d.ZeroQuotient : ℝ) - 1) * d.diameter) ∧
      finiteMin (fun p : CatalogPlan tasks T => p.cost d.quotientMetric.d initial) ≤
        (Fintype.card d.ZeroQuotient : ℝ) *
          finiteMin (fun p : CatalogPlan tasks T => p.cost d.quotientDistance initial) +
            ((Fintype.card d.ZeroQuotient : ℝ) - 1) * d.diameter := by
  classical
  refine ⟨d.roundTrip_eq_zero_iff, ?_, ?_⟩
  · intro x z p
    have h := p.reverse_path_bound d.quotientDirectedDistance
    have hk : 0 ≤ (Fintype.card d.ZeroQuotient : ℝ) - 1 := by
      have hn : 1 ≤ Fintype.card d.ZeroQuotient := Fintype.card_pos_iff.mpr inferInstance
      have hn' : (1 : ℝ) ≤ Fintype.card d.ZeroQuotient := by exact_mod_cast hn
      linarith
    have hm := mul_le_mul_of_nonneg_left d.quotient_diameter_le hk
    change p.reverseWeight d.quotientDirectedDistance ≤
      ((Fintype.card d.ZeroQuotient : ℝ) - 1) * p.weight d.quotientDistance +
        ((Fintype.card d.ZeroQuotient : ℝ) - 1) * d.quotientDirectedDistance.diameter at h
    linarith
  · let p := finiteArgmin (fun p : CatalogPlan tasks T => p.cost d.quotientDistance initial)
    exact (finiteMin_le _ p).trans (d.plan_roundTrip_bound initial tasks p)

/-- The actual directed movement follows the support-state algorithm's catalog plan. -/
noncomputable def physicalAlgorithmCost (initial : d.ZeroQuotient)
    (tasks : ℕ → ServiceTask d.ZeroQuotient) (T : ℕ) : ℝ :=
  (d.quotientMetric.algorithmPlan initial tasks T).cost d.quotientDistance initial

noncomputable def directedOpt (initial : d.ZeroQuotient)
    (tasks : ℕ → ServiceTask d.ZeroQuotient) (T : ℕ) : ℝ :=
  finiteMin (fun p : CatalogPlan tasks T => p.cost d.quotientDistance initial)

/-- Theorem J3, Eq. (8.6e). Both offline reductions and the metric WFA estimate are derived
above. `physicalAlgorithmCost` uses directed shortest moves, not round-trip charges. -/
theorem thmJ3_support_wfa_directed_competitive_bound (initial : d.ZeroQuotient)
    (tasks : ℕ → ServiceTask d.ZeroQuotient) (T : ℕ) :
    d.physicalAlgorithmCost initial tasks T ≤
      (Fintype.card d.ZeroQuotient : ℝ) * (2 * (Fintype.card d.ZeroQuotient : ℝ) - 1) *
        d.directedOpt initial tasks T +
          ((Fintype.card d.ZeroQuotient : ℝ) - 1) *
            (2 * (Fintype.card d.ZeroQuotient : ℝ) + 3) * d.diameter := by
  classical
  let k : ℝ := Fintype.card d.ZeroQuotient
  have hk : 1 ≤ k := by
    have hn : 1 ≤ Fintype.card d.ZeroQuotient := Fintype.card_pos_iff.mpr inferInstance
    change (1 : ℝ) ≤ (Fintype.card d.ZeroQuotient : ℝ)
    exact_mod_cast hn
  have hm := d.quotientMetric.metric_competitive_bound initial tasks T
  rw [d.quotientMetric.min_work_eq_opt] at hm
  have ho := (d.lemJ4_1_zero_quotient_and_reverse_path_bound initial tasks T).2.2
  have ha : d.physicalAlgorithmCost initial tasks T ≤
      d.quotientMetric.algorithmCost initial tasks T := by
    rw [← d.quotientMetric.algorithmPlan_cost]
    exact CatalogPlan.cost_mono (fun x y => by
      change d.quotientDistance x y ≤ d.quotientDistance x y + d.quotientDistance y x
      linarith [d.quotient_nonneg y x]) initial _
  have hopt := mul_le_mul_of_nonneg_left ho (show 0 ≤ 2 * k - 1 by linarith)
  have hdiam := mul_le_mul_of_nonneg_left d.roundTrip_diameter_le
    (show 0 ≤ 2 * (k - 1) by linarith)
  change d.physicalAlgorithmCost initial tasks T ≤
    k * (2 * k - 1) * d.directedOpt initial tasks T + (k - 1) * (2 * k + 3) * d.diameter
  change _ ≤ (2 * k - 1) * _ + 2 * (k - 1) * _ at hm
  change _ ≤ (2 * k - 1) * (k * d.directedOpt initial tasks T + (k - 1) * d.diameter) at hopt
  nlinarith

theorem singleton_exact_optimality (initial : d.ZeroQuotient)
    (tasks : ℕ → ServiceTask d.ZeroQuotient) (T : ℕ)
    (hk : Fintype.card d.ZeroQuotient = 1) :
    d.physicalAlgorithmCost initial tasks T = d.directedOpt initial tasks T := by
  classical
  have h := d.thmJ3_support_wfa_directed_competitive_bound initial tasks T
  rw [hk] at h
  norm_num at h
  exact le_antisymm h (finiteMin_le _ _)

/-- Total control-accounted cost, Eq. (8.6f); all per-request charges are explicit. -/
theorem total_control_accounted_bound (initial : d.ZeroQuotient)
    (tasks : ℕ → ServiceTask d.ZeroQuotient) (T : ℕ)
    (compile perRequest : ℝ) (control : ℕ → ℝ)
    (hcontrol : ∀ t < T, control t ≤ perRequest) :
    d.physicalAlgorithmCost initial tasks T + compile + (∑ t ∈ Finset.range T, control t) ≤
      (Fintype.card d.ZeroQuotient : ℝ) * (2 * (Fintype.card d.ZeroQuotient : ℝ) - 1) *
        d.directedOpt initial tasks T +
          ((Fintype.card d.ZeroQuotient : ℝ) - 1) *
            (2 * (Fintype.card d.ZeroQuotient : ℝ) + 3) * d.diameter + compile + perRequest * T := by
  classical
  have ha := d.thmJ3_support_wfa_directed_competitive_bound initial tasks T
  have hc := Finset.sum_le_sum (s := Finset.range T)
    (fun t ht => hcontrol t (Finset.mem_range.mp ht))
  simp only [Finset.sum_const, Finset.card_range, nsmul_eq_mul] at hc
  nlinarith

omit [Fintype C] [Nonempty C] in
theorem control_absorption (initial : d.ZeroQuotient)
    (tasks : ℕ → ServiceTask d.ZeroQuotient) (T : ℕ)
    {σ perRequest : ℝ} (hσ : 0 < σ) (hp : 0 ≤ perRequest)
    (floor : ∀ n i, σ ≤ (tasks n).cost i) :
    perRequest * T ≤ (perRequest / σ) * d.directedOpt initial tasks T := by
  classical
  have hf : σ * T ≤ d.directedOpt initial tasks T := by
    apply le_finiteMin
    intro p
    exact CatalogPlan.positive_floor d.quotientDirectedDistance initial floor p
  have hratio : 0 ≤ perRequest / σ := div_nonneg hp hσ.le
  have hm := mul_le_mul_of_nonneg_left hf hratio
  have he : (perRequest / σ) * (σ * (T : ℝ)) = perRequest * T := by
    field_simp
  rw [he] at hm
  exact hm

/-- With a positive issuance floor, the control term enters the competitive coefficient
as exactly `perRequest / σ`; compilation and the directed-diameter term remain additive. -/
theorem absorbed_control_accounted_bound (initial : d.ZeroQuotient)
    (tasks : ℕ → ServiceTask d.ZeroQuotient) (T : ℕ)
    (compile perRequest : ℝ) (control : ℕ → ℝ) {σ : ℝ}
    (hσ : 0 < σ) (hp : 0 ≤ perRequest)
    (floor : ∀ n i, σ ≤ (tasks n).cost i)
    (hcontrol : ∀ t < T, control t ≤ perRequest) :
    d.physicalAlgorithmCost initial tasks T + compile + (∑ t ∈ Finset.range T, control t) ≤
      ((Fintype.card d.ZeroQuotient : ℝ) * (2 * (Fintype.card d.ZeroQuotient : ℝ) - 1) +
        perRequest / σ) * d.directedOpt initial tasks T +
          ((Fintype.card d.ZeroQuotient : ℝ) - 1) *
            (2 * (Fintype.card d.ZeroQuotient : ℝ) + 3) * d.diameter + compile := by
  classical
  have h := d.total_control_accounted_bound initial tasks T compile perRequest control hcontrol
  have ha := d.control_absorption initial tasks T hσ hp floor
  nlinarith

end DirectedDistance

namespace ServiceTask

variable {C : Type*} (t : ServiceTask C) (d : DirectedDistance C)

/-- Class costs minimize over the original complete catalog, not an arbitrary representative. -/
def quotient : ServiceTask d.ZeroQuotient where
  Implementation := t.Implementation
  finiteImplementation := t.finiteImplementation
  nonemptyImplementation := t.nonemptyImplementation
  location i := Quotient.mk _ (t.location i)
  cost := t.cost
  cost_nonneg := t.cost_nonneg

theorem quotient_service_attained {x : d.ZeroQuotient} (h : (t.quotient d).Feasible x) :
    ∃ i : t.Implementation,
      Quotient.mk d.zeroSetoid (t.location i) = x ∧
        t.cost i = (t.quotient d).serviceCost x ∧
          ∀ c, Quotient.mk d.zeroSetoid c = x →
            d.d c (t.location i) = 0 ∧ d.d (t.location i) c = 0 := by
  obtain ⟨i, hi, hc⟩ := (t.quotient d).serviceCost_attained h
  refine ⟨i, hi, hc, ?_⟩
  intro c hc'
  exact Quotient.exact (hc'.trans hi.symm)

/-- The finite vector of minimum feasible state costs. Expensive redundant catalog entries
are removed before evaluating the normalized update registers. -/
noncomputable def minimized [Fintype C] : ServiceTask C := by
  classical
  let State := {c : C // t.Feasible c}
  have hn : Nonempty State := by
    obtain ⟨i⟩ := t.nonemptyImplementation
    exact ⟨⟨t.location i, i, rfl⟩⟩
  exact {
    Implementation := Fin (Fintype.card State)
    finiteImplementation := inferInstance
    nonemptyImplementation := ⟨⟨0, Fintype.card_pos_iff.mpr hn⟩⟩
    location i := ((Fintype.equivFin State).symm i).1
    cost i := t.serviceCost ((Fintype.equivFin State).symm i).1
    cost_nonneg i := t.serviceCost_nonneg ((Fintype.equivFin State).symm i).1 }

noncomputable def minimizedState [Fintype C] (i : t.minimized.Implementation) :
    {c : C // t.Feasible c} := by
  classical
  exact (Fintype.equivFin _).symm i

noncomputable def minimizedIndex [Fintype C] (c : C) (hc : t.Feasible c) :
    t.minimized.Implementation := by
  classical
  exact Fintype.equivFin {c : C // t.Feasible c} ⟨c, hc⟩

@[simp] theorem minimized_location [Fintype C] (c : C) (hc : t.Feasible c) :
    t.minimized.location (t.minimizedIndex c hc) = c := by
  classical
  simp only [minimized, minimizedIndex, Equiv.symm_apply_apply]

@[simp] theorem minimized_cost [Fintype C] (c : C) (hc : t.Feasible c) :
    t.minimized.cost (t.minimizedIndex c hc) = t.serviceCost c := by
  classical
  simp only [minimized, minimizedIndex, Equiv.symm_apply_apply]

theorem serviceCost_on_grid {η : ℝ} (h : ∀ i, OnGrid η (t.cost i))
    {c : C} (hc : t.Feasible c) : OnGrid η (t.serviceCost c) := by
  obtain ⟨i, _, hi⟩ := t.serviceCost_attained hc
  rw [← hi]
  exact h i

end ServiceTask

namespace ServiceMetric

variable {C : Type*} [Fintype C] (m : ServiceMetric C)

/-- Eq. (8.6d) is exactly the minimum over feasible state costs `f_t`, even when the
published physical catalog has several implementations at the same state. -/
theorem update_eq_minimized (w : C → ℝ) (t : ServiceTask C) (x : C) :
    m.update w t x = m.update w t.minimized x := by
  apply le_antisymm
  · apply le_finiteMin
    intro j
    let c := t.minimizedState j
    obtain ⟨i, hi, hc⟩ := t.serviceCost_attained c.2
    have h := m.update_le w t x i
    change m.update w t x ≤ w c.1 + t.serviceCost c.1 + m.d c.1 x
    rw [hi, hc] at h
    exact h
  · apply le_finiteMin
    intro i
    have h := m.update_le w t.minimized x (t.minimizedIndex (t.location i) ⟨i, rfl⟩)
    have hl := t.minimized_location (t.location i) ⟨i, rfl⟩
    have hc := t.minimized_cost (t.location i) ⟨i, rfl⟩
    rw [hl, hc] at h
    change m.update w t.minimized x ≤ w (t.location i) +
      t.serviceCost (t.location i) + m.d (t.location i) x at h
    linarith [t.serviceCost_le i]

variable [Nonempty C]

/-- Only the minimum finite service fees need the cap `Q`; redundant implementations can
cost more. Together with `update_eq_minimized`, this is the actual update-register bound. -/
theorem minimum_service_register_bound {w : C → ℝ} (hw : m.Lipschitz w)
    (t : ServiceTask C) {η Q : ℝ} (hη : 0 < η)
    (hQ : ∀ c, t.Feasible c → t.serviceCost c ≤ Q)
    (hg : ∀ x, OnGrid η (w x)) (hf : ∀ i, OnGrid η (t.cost i))
    (hm : ∀ x y, OnGrid η (m.d x y)) (c : C) (hc : t.Feasible c) (x : C) :
    ∃ n : ℕ,
      m.normalized w c + t.serviceCost c + m.d c x = η * n ∧
        (n : ℝ) ≤ (Q + 2 * m.toDirectedDistance.diameter) / η := by
  have h := m.integer_register_bound hw t.minimized hη
    (fun i => hQ (t.minimizedState i).1 (t.minimizedState i).2) hg
    (fun i => t.serviceCost_on_grid hf (t.minimizedState i).2) hm (t.minimizedIndex c hc) x
  simpa only [t.minimized_location, t.minimized_cost] using h

end ServiceMetric

namespace PhysicalGraph

variable {C A : Type*} (G : PhysicalGraph C A) {η : ℝ}

theorem Path.cost_on_grid (h : ∀ c a, OnGrid η (G.cost c a)) {c z : C} (p : G.Path c z) :
    OnGrid η p.cost := by
  induction p with
  | nil => exact ⟨0, by simp [Path.cost]⟩
  | cons a ha p ih => exact (h _ a).add ih

theorem distance_on_grid [Fintype C] [Fintype A] (connected : G.StronglyConnected)
    (h : ∀ c a, OnGrid η (G.cost c a)) (c z : C) : OnGrid η (G.distance connected c z) :=
  (G.shortest connected c z).cost_on_grid G h

theorem roundTrip_on_grid [Fintype C] [Fintype A] (connected : G.StronglyConnected)
    (h : ∀ c a, OnGrid η (G.cost c a))
    (x y : (G.directedDistance connected).ZeroQuotient) :
    OnGrid η ((G.directedDistance connected).roundTrip x y) := by
  induction x using Quotient.inductionOn with | _ x =>
    induction y using Quotient.inductionOn with | _ y =>
      exact (G.distance_on_grid connected h x y).add (G.distance_on_grid connected h y x)

end PhysicalGraph

theorem PhysicalTask.cost_on_grid {C A : Type*} {G : PhysicalGraph C A} (t : PhysicalTask G)
    {η : ℝ} (hG : ∀ c a, OnGrid η (G.cost c a)) (hf : ∀ i, OnGrid η (t.fee i))
    (i : t.Implementation) : OnGrid η (t.cost i) := by
  rw [t.cost_exact]
  exact ((t.implementationPath i).cost_on_grid G hG).add (hf i)

theorem PhysicalTask.quotient_service_zero_path {C A : Type*} [Fintype C] [Fintype A]
    {G : PhysicalGraph C A} (connected : G.StronglyConnected) (t : PhysicalTask G)
    {x : (G.directedDistance connected).ZeroQuotient}
    (h : (t.toServiceTask.quotient (G.directedDistance connected)).Feasible x) :
    ∃ i : t.Implementation,
      Quotient.mk (G.directedDistance connected).zeroSetoid (t.location i) = x ∧
        t.cost i = (t.toServiceTask.quotient (G.directedDistance connected)).serviceCost x ∧
          ∀ c, Quotient.mk (G.directedDistance connected).zeroSetoid c = x →
            ∃ p : G.Path c (t.location i), p.cost = 0 := by
  obtain ⟨i, hi, hc, hz⟩ := t.toServiceTask.quotient_service_attained (G.directedDistance connected) h
  refine ⟨i, hi, hc, ?_⟩
  intro c hc'
  exact ⟨G.shortest connected c (t.location i), (hz c hc').1⟩

namespace CatalogPlan

variable {C : Type*} (d : DirectedDistance C) (tasks : ℕ → ServiceTask C)

def toQuotient : {T : ℕ} → CatalogPlan tasks T →
    CatalogPlan (fun n => (tasks n).quotient d) T
  | 0, _ => PUnit.unit
  | _ + 1, (p, i) => (toQuotient p, i)

def ofQuotient : {T : ℕ} → CatalogPlan (fun n => (tasks n).quotient d) T →
    CatalogPlan tasks T
  | 0, _ => PUnit.unit
  | _ + 1, (p, i) => (ofQuotient p, i)

theorem toQuotient_endpoint (initial : C) {T : ℕ} (p : CatalogPlan tasks T) :
    (toQuotient d tasks p).endpoint (Quotient.mk _ initial) =
      Quotient.mk _ (p.endpoint initial) := by
  cases T <;> rfl

theorem toQuotient_cost (initial : C) {T : ℕ} (p : CatalogPlan tasks T) :
    (toQuotient d tasks p).cost d.quotientDistance (Quotient.mk _ initial) = p.cost d.d initial := by
  induction T with
  | zero => rfl
  | succ n ih =>
    obtain ⟨p, i⟩ := p
    change (toQuotient d tasks p).cost d.quotientDistance (Quotient.mk _ initial) +
      d.quotientDistance ((toQuotient d tasks p).endpoint (Quotient.mk _ initial))
        (Quotient.mk _ ((tasks n).location i)) + (tasks n).cost i =
          p.cost d.d initial + d.d (p.endpoint initial) ((tasks n).location i) + (tasks n).cost i
    rw [toQuotient_endpoint, DirectedDistance.quotientDistance_mk, ih]

theorem toQuotient_ofQuotient {T : ℕ}
    (p : CatalogPlan (fun n => (tasks n).quotient d) T) :
    toQuotient d tasks (ofQuotient d tasks p) = p := by
  induction T with
  | zero => cases p; rfl
  | succ n ih =>
    obtain ⟨p, i⟩ := p
    change (toQuotient d tasks (ofQuotient d tasks p), i) = (p, i)
    rw [ih]

theorem quotient_opt_exact (initial : C) (T : ℕ) :
    finiteMin (fun p : CatalogPlan (fun n => (tasks n).quotient d) T =>
      p.cost d.quotientDistance (Quotient.mk _ initial)) =
        finiteMin (fun p : CatalogPlan tasks T => p.cost d.d initial) := by
  apply le_antisymm
  · let p := finiteArgmin (fun p : CatalogPlan tasks T => p.cost d.d initial)
    have h := finiteMin_le
      (fun q : CatalogPlan (fun n => (tasks n).quotient d) T =>
        q.cost d.quotientDistance (Quotient.mk _ initial)) (toQuotient d tasks p)
    rw [toQuotient_cost] at h
    exact h
  · apply le_finiteMin
    intro p
    have h := finiteMin_le (fun q : CatalogPlan tasks T => q.cost d.d initial) (ofQuotient d tasks p)
    rw [← toQuotient_cost d tasks initial, toQuotient_ofQuotient] at h
    exact h

end CatalogPlan

namespace PhysicalExecution

variable {C : Type u} {A : Type v} (G : PhysicalGraph C A)

def taskPrefix (tasks : ℕ → PhysicalTask G) : ℕ → List (PhysicalTask G)
  | 0 => []
  | n + 1 => taskPrefix tasks n ++ [tasks n]

def Configurations.endpoint : (ts : List (PhysicalTask G)) → C → Configurations G ts → C
  | [], c, _ => c
  | _ :: ts, _, (x, rest) => Configurations.endpoint ts x.1 rest

def Configurations.append : (ts us : List (PhysicalTask G)) →
    Configurations G ts → Configurations G us → Configurations G (ts ++ us)
  | [], _, _, q => q
  | _ :: ts, us, (x, rest), q => (x, Configurations.append ts us rest q)

theorem configurationCost_append (d : C → C → ℝ) (ts us : List (PhysicalTask G))
    (c : C) (p : Configurations G ts) (q : Configurations G us) :
    configurationCost G d (ts ++ us) c (Configurations.append G ts us p q) =
      configurationCost G d ts c p +
        configurationCost G d us (Configurations.endpoint G ts c p) q := by
  induction ts generalizing c with
  | nil => simp [Configurations.append, configurationCost, Configurations.endpoint]
  | cons t ts ih =>
    obtain ⟨x, rest⟩ := p
    simp only [List.cons_append, Configurations.append, configurationCost, Configurations.endpoint, ih]
    ring

theorem endpoint_append (ts us : List (PhysicalTask G)) (c : C)
    (p : Configurations G ts) (q : Configurations G us) :
    Configurations.endpoint G (ts ++ us) c (Configurations.append G ts us p q) =
      Configurations.endpoint G us (Configurations.endpoint G ts c p) q := by
  induction ts generalizing c with
  | nil => rfl
  | cons t ts ih => exact ih p.1.1 p.2

theorem configurations_split (ts us : List (PhysicalTask G)) (p : Configurations G (ts ++ us)) :
    ∃ a : Configurations G ts, ∃ b : Configurations G us,
      Configurations.append G ts us a b = p := by
  induction ts with
  | nil => exact ⟨PUnit.unit, p, rfl⟩
  | cons t ts ih =>
    obtain ⟨x, rest⟩ := p
    obtain ⟨a, b, hab⟩ := ih rest
    exact ⟨(x, a), b, congrArg (fun rest => (x, rest)) hab⟩

theorem catalog_to_configurations (d : C → C → ℝ) (tasks : ℕ → PhysicalTask G)
    (initial : C) (T : ℕ) (p : CatalogPlan (fun n => (tasks n).toServiceTask) T) :
    ∃ q : Configurations G (taskPrefix G tasks T),
      Configurations.endpoint G (taskPrefix G tasks T) initial q = p.endpoint initial ∧
        configurationCost G d (taskPrefix G tasks T) initial q ≤ p.cost d initial := by
  induction T with
  | zero => exact ⟨PUnit.unit, rfl, le_rfl⟩
  | succ n ih =>
    obtain ⟨p, i⟩ := p
    obtain ⟨q, hend, hcost⟩ := ih p
    let singleton : Configurations G [tasks n] := (⟨(tasks n).location i, i, rfl⟩, PUnit.unit)
    refine ⟨Configurations.append G _ _ q singleton, ?_, ?_⟩
    · change Configurations.endpoint G (taskPrefix G tasks n ++ [tasks n]) initial
        (Configurations.append G _ _ q singleton) = (tasks n).location i
      rw [endpoint_append, hend]
      rfl
    · change configurationCost G d (taskPrefix G tasks n ++ [tasks n]) initial
        (Configurations.append G _ _ q singleton) ≤
          CatalogPlan.cost (tasks := fun n => (tasks n).toServiceTask) (n := n + 1) d initial (p, i)
      rw [configurationCost_append, hend]
      change _ + (d (p.endpoint initial) ((tasks n).location i) +
        (tasks n).serviceCost ((tasks n).location i) + 0) ≤
          p.cost d initial + d (p.endpoint initial) ((tasks n).location i) + (tasks n).cost i
      linarith [(tasks n).serviceCost_le i]

theorem configurations_to_catalog (d : C → C → ℝ) (tasks : ℕ → PhysicalTask G)
    (initial : C) (T : ℕ) (q : Configurations G (taskPrefix G tasks T)) :
    ∃ p : CatalogPlan (fun n => (tasks n).toServiceTask) T,
      p.endpoint initial = Configurations.endpoint G (taskPrefix G tasks T) initial q ∧
        p.cost d initial = configurationCost G d (taskPrefix G tasks T) initial q := by
  induction T with
  | zero => exact ⟨PUnit.unit, rfl, rfl⟩
  | succ n ih =>
    obtain ⟨a, b, hab⟩ := configurations_split G (taskPrefix G tasks n) [tasks n] q
    obtain ⟨x, rest⟩ := b
    obtain ⟨p, hend, hcost⟩ := ih a
    obtain ⟨i, hi, hc⟩ := (tasks n).serviceCost_attained x.2
    let singleton : Configurations G [tasks n] := (x, rest)
    have hab' : Configurations.append G (taskPrefix G tasks n) [tasks n] a singleton = q := hab
    refine ⟨(p, i), ?_, ?_⟩
    · change (tasks n).location i = Configurations.endpoint G (taskPrefix G tasks n ++ [tasks n]) initial q
      rw [← hab', endpoint_append]
      exact hi
    · change CatalogPlan.cost (tasks := fun n => (tasks n).toServiceTask) (n := n + 1) d initial (p, i) =
        configurationCost G d (taskPrefix G tasks n ++ [tasks n]) initial q
      rw [← hab', configurationCost_append]
      change p.cost d initial + d (p.endpoint initial) ((tasks n).location i) +
        (tasks n).cost i = _ + (d (Configurations.endpoint G _ initial a) x.1 +
          (tasks n).serviceCost x.1 + 0)
      rw [hcost, hend, hi, hc]
      ring

namespace Trajectory

variable {G}

def append {ts us : List (PhysicalTask G)} {c y z : C} :
    Trajectory G ts c y → Trajectory G us y z → Trajectory G (ts ++ us) c z
  | .nil _, q => q
  | .cons i move rest, q => .cons i move (rest.append q)

theorem cost_append {ts us : List (PhysicalTask G)} {c y z : C}
    (p : Trajectory G ts c y) (q : Trajectory G us y z) :
    (p.append q).cost = p.cost + q.cost := by
  induction p with
  | nil => simp [append, cost]
  | cons i move rest ih => simp only [append, cost, ih]; ring

end Trajectory

variable [Fintype C] [Fintype A]

theorem realize_catalog_plan (connected : G.StronglyConnected) (tasks : ℕ → PhysicalTask G)
    (initial : C) (T : ℕ) (p : CatalogPlan (fun n => (tasks n).toServiceTask) T) :
    ∃ z, ∃ e : Trajectory G (taskPrefix G tasks T) initial z,
      z = p.endpoint initial ∧ e.cost = p.cost (G.distance connected) initial := by
  induction T with
  | zero => exact ⟨initial, .nil initial, rfl, rfl⟩
  | succ n ih =>
    obtain ⟨p, i⟩ := p
    obtain ⟨z, e, hend, hcost⟩ := ih p
    let last : Trajectory G [tasks n] z ((tasks n).location i) :=
      .cons i (G.shortest connected z ((tasks n).location i)) (.nil _)
    refine ⟨(tasks n).location i, e.append last, rfl, ?_⟩
    change @Trajectory.cost C A G (taskPrefix G tasks n ++ [tasks n]) initial
      ((tasks n).location i) (e.append last) =
        CatalogPlan.cost (tasks := fun n => (tasks n).toServiceTask) (n := n + 1)
          (G.distance connected) initial (p, i)
    rw [Trajectory.cost_append, hcost]
    change p.cost (G.distance connected) initial +
      (G.distance connected z ((tasks n).location i) + (tasks n).cost i + 0) =
        p.cost (G.distance connected) initial +
          G.distance connected (p.endpoint initial) ((tasks n).location i) + (tasks n).cost i
    rw [hend]
    ring

/-- The catalog-plan optimizer used by WFA is the same physical optimizer as J2. -/
theorem physicalOpt_eq_catalogOpt (connected : G.StronglyConnected)
    (tasks : ℕ → PhysicalTask G) (initial : C) (T : ℕ) :
    physicalOpt G (taskPrefix G tasks T) initial =
      finiteMin (fun p : CatalogPlan (fun n => (tasks n).toServiceTask) T =>
        p.cost (G.distance connected) initial) := by
  classical
  rw [thmJ2_physical_exec_eq_task_system G connected]
  apply le_antisymm
  · let p := finiteArgmin (fun p : CatalogPlan (fun n => (tasks n).toServiceTask) T =>
      p.cost (G.distance connected) initial)
    obtain ⟨q, _, hq⟩ := catalog_to_configurations G (G.distance connected) tasks initial T p
    exact (finiteMin_le _ q).trans hq
  · let q := finiteArgmin (configurationCost G (G.distance connected) (taskPrefix G tasks T) initial)
    obtain ⟨p, _, hp⟩ := configurations_to_catalog G (G.distance connected) tasks initial T q
    exact (finiteMin_le _ p).trans hp.le

variable [Nonempty C]

/-- J3 at the actual physical boundary: a complete peak-certified trajectory realizes the
quotient algorithm's directed charges, and its comparator is exactly J2's physical optimum. -/
theorem thmJ3_physical_implementation (connected : G.StronglyConnected)
    (tasks : ℕ → PhysicalTask G) (initial : C) (T : ℕ) :
    let d := G.directedDistance connected
    let qtasks := fun n => (tasks n).toServiceTask.quotient d
    let s₀ := Quotient.mk d.zeroSetoid initial
    ∃ z, ∃ e : Trajectory G (taskPrefix G tasks T) initial z,
      e.cost = d.physicalAlgorithmCost s₀ qtasks T ∧
        e.cost ≤ (Fintype.card d.ZeroQuotient : ℝ) *
          (2 * (Fintype.card d.ZeroQuotient : ℝ) - 1) * physicalOpt G (taskPrefix G tasks T) initial +
            ((Fintype.card d.ZeroQuotient : ℝ) - 1) *
              (2 * (Fintype.card d.ZeroQuotient : ℝ) + 3) * d.diameter ∧
        (Fintype.card d.ZeroQuotient = 1 → e.cost = physicalOpt G (taskPrefix G tasks T) initial) := by
  classical
  dsimp only
  let d := G.directedDistance connected
  let ts := fun n => (tasks n).toServiceTask
  let qs := fun n => (ts n).quotient d
  let s₀ := Quotient.mk d.zeroSetoid initial
  let qp := d.quotientMetric.algorithmPlan s₀ qs T
  let p := CatalogPlan.ofQuotient d ts qp
  obtain ⟨z, e, _, he⟩ := realize_catalog_plan G connected tasks initial T p
  have hp : p.cost d.d initial = qp.cost d.quotientDistance s₀ := by
    rw [← CatalogPlan.toQuotient_cost d ts initial p, CatalogPlan.toQuotient_ofQuotient]
  have he' : e.cost = d.physicalAlgorithmCost s₀ qs T := he.trans hp
  have ho : d.directedOpt s₀ qs T = physicalOpt G (taskPrefix G tasks T) initial := by
    exact (CatalogPlan.quotient_opt_exact d ts initial T).trans
      (physicalOpt_eq_catalogOpt G connected tasks initial T).symm
  refine ⟨z, e, he', ?_, ?_⟩
  · rw [he']
    have h := d.thmJ3_support_wfa_directed_competitive_bound s₀ qs T
    rw [ho] at h
    exact h
  · intro hk
    rw [he', d.singleton_exact_optimality s₀ qs T hk, ho]

end PhysicalExecution

namespace SupportNecessity

def metric : ServiceMetric Bool where
  d x y := if x = y then 0 else 1
  nonneg x y := by split <;> norm_num
  self x := by simp
  triangle x y z := by cases x <;> cases y <;> cases z <;> norm_num
  symmetric x y := by cases x <;> cases y <;> norm_num
  separated x y := by cases x <;> cases y <;> norm_num

def task : ServiceTask Bool where
  Implementation := Bool
  finiteImplementation := inferInstance
  nonemptyImplementation := inferInstance
  location := id
  cost b := if b then 0 else 3
  cost_nonneg b := by cases b <;> norm_num

theorem update_false : metric.update (metric.d false) task false = 2 := by
  apply le_antisymm
  · have h := metric.update_le (metric.d false) task false true
    change metric.update (metric.d false) task false ≤ (1 : ℝ) + 0 + 1 at h
    norm_num at h
    exact h
  · apply le_finiteMin
    intro i
    cases i
    · change (2 : ℝ) ≤ 0 + 3 + 0
      norm_num
    · change (2 : ℝ) ≤ 1 + 0 + 1
      norm_num

theorem update_true : metric.update (metric.d false) task true = 1 := by
  apply le_antisymm
  · simpa [metric, task] using metric.update_le (metric.d false) task true true
  · apply le_finiteMin
    intro i
    cases i
    · change (1 : ℝ) ≤ 0 + 3 + 1
      norm_num
    · change (1 : ℝ) ≤ 1 + 0 + 0
      norm_num

/-- The non-support endpoint `false` ties for the terminally closed argmin, although its
work value is 2 while serving there would cost 3. Thus arbitrary tie-breaking is unsound. -/
theorem non_support_tie_counterexample :
    (∀ y : Bool, metric.update (metric.d false) task false + metric.d false false ≤
      metric.update (metric.d false) task y + metric.d y false) ∧
      metric.update (metric.d false) task false ≠ metric.d false false + task.serviceCost false := by
  constructor
  · intro y
    cases y
    · rw [update_false]
    · rw [update_false, update_true]
      norm_num [metric]
  · have hf : task.serviceCost false = 3 := by
      obtain ⟨i, hi, hc⟩ := task.serviceCost_attained (show task.Feasible false from ⟨false, rfl⟩)
      have : i = false := hi
      subst i
      simpa [task] using hc.symm
    rw [update_false, hf]
    norm_num [metric]

end SupportNecessity

namespace SharedDiamond

inductive Object
  | root | left | right | target
  deriving DecidableEq

instance : Fintype Object :=
  ⟨{.root, .left, .right, .target}, by intro x; cases x <;> simp⟩

inductive Action
  | load (o : Object)
  | evict (o : Object)
  | computeLeft | computeRight | computeTarget
  deriving DecidableEq

open Object AlayaFormal.JointExecution.SharedDiamond.Action

instance : Fintype Action :=
  ⟨{load root, load left, load right, load target, evict root, evict left, evict right,
      evict target, computeLeft, computeRight, computeTarget}, by
    intro a
    cases a with
    | load o => cases o <;> simp
    | evict o => cases o <;> simp
    | computeLeft => simp
    | computeRight => simp
    | computeTarget => simp⟩

def loadCost : Object → ℕ
  | root => 4
  | left => 6
  | right => 6
  | target => 9

def actionCost : Action → ℕ
  | load o => loadCost o
  | evict _ => 0
  | computeLeft | computeRight | computeTarget => 1

def next (c : Finset Object) : Action → Finset Object
  | load o => insert o c
  | evict o => c.erase o
  | computeLeft => insert left c
  | computeRight => insert right c
  | computeTarget => insert target c

def enabled (c : Finset Object) : Action → Prop
  | load o => o ∉ c
  | evict o => o ∈ c
  | computeLeft => root ∈ c ∧ left ∉ c
  | computeRight => root ∈ c ∧ right ∉ c
  | computeTarget => left ∈ c ∧ right ∈ c ∧ target ∉ c

instance (c : Finset Object) : (a : Action) → Decidable (enabled c a)
  | load o => inferInstanceAs (Decidable (o ∉ c))
  | evict o => inferInstanceAs (Decidable (o ∈ c))
  | computeLeft => inferInstanceAs (Decidable (root ∈ c ∧ left ∉ c))
  | computeRight => inferInstanceAs (Decidable (root ∈ c ∧ right ∉ c))
  | computeTarget => inferInstanceAs (Decidable (left ∈ c ∧ right ∈ c ∧ target ∉ c))

/-- Outputs are inserted while every input remains resident. Eviction is a separate action. -/
def graph (capacity : ℕ) : PhysicalGraph (Finset Object) Action where
  precondition c a := c.card ≤ capacity ∧ enabled c a
  decidablePrecondition _ _ := inferInstance
  successor := next
  cost _ a := actionCost a
  cost_nonneg _ _ := Nat.cast_nonneg _
  peak c a := max c.card (next c a).card
  capacity := capacity

def configurations (capacity : ℕ) : Finset (Finset Object) :=
  Finset.univ.filter (fun c => c.card ≤ capacity)

def edges (capacity : ℕ) : Finset (Finset Object × Action) :=
  Finset.univ.filter (fun p => (graph capacity).Legal p.1 p.2)

theorem configuration_counts : (configurations 3).card = 15 ∧
    (configurations 2).card = 11 := by decide

theorem edge_counts : (edges 3).card = 63 ∧ (edges 2).card = 34 := by decide

theorem no_conjunctive_edge_at_two :
    ∀ c : Finset Object, ¬(graph 2).Legal c computeTarget := by decide

theorem computeTarget_edge_count_at_two :
    ((edges 2).filter (fun p => p.2 = computeTarget)).card = 0 := by decide

/-- A distance lower certificate based on acquired shared work, rather than branch sums. -/
def lowerSeven (c : Finset Object) : ℕ :=
  if target ∈ c then 7 else
    if left ∈ c ∧ right ∈ c then 6 else
      if left ∈ c ∨ right ∈ c then 5 else if root ∈ c then 4 else 0

def lowerNine (c : Finset Object) : ℕ := if target ∈ c then 9 else 0

theorem lowerSeven_step : ∀ c : Finset Object, ∀ a : Action,
    enabled c a → lowerSeven (next c a) ≤ lowerSeven c + actionCost a := by decide

theorem lowerNine_step : ∀ c : Finset Object, ∀ a : Action,
    (graph 2).Legal c a → lowerNine (next c a) ≤ lowerNine c + actionCost a := by decide

theorem potential_path {C A : Type*} (G : PhysicalGraph C A) (v : C → ℝ)
    (hv : ∀ c a, G.Legal c a → v (G.successor c a) ≤ v c + G.cost c a)
    {c z : C} (p : G.Path c z) : v z ≤ v c + p.cost := by
  induction p with
  | nil => simp [PhysicalGraph.Path.cost]
  | @cons c z a ha p ih =>
    have hs := hv c a ha
    simp only [PhysicalGraph.Path.cost]
    linarith

theorem materialize_lower_seven {c : Finset Object} (p : (graph 3).Path ∅ c)
    (h : target ∈ c) : (7 : ℝ) ≤ p.cost := by
  have hp := potential_path (graph 3) (fun c => (lowerSeven c : ℝ)) (by
    intro c a ha
    change (lowerSeven (next c a) : ℝ) ≤ (lowerSeven c : ℝ) + (actionCost a : ℝ)
    exact_mod_cast lowerSeven_step c a ha.1.2) p
  simpa [lowerSeven, h] using hp

theorem materialize_lower_nine {c : Finset Object} (p : (graph 2).Path ∅ c)
    (h : target ∈ c) : (9 : ℝ) ≤ p.cost := by
  have hp := potential_path (graph 2) (fun c => (lowerNine c : ℝ)) (by
    intro c a ha
    change (lowerNine (next c a) : ℝ) ≤ (lowerNine c : ℝ) + (actionCost a : ℝ)
    exact_mod_cast lowerNine_step c a ha) p
  simpa [lowerNine, h] using hp

def afterRoot : Finset Object := next ∅ (load root)
def afterLeft : Finset Object := next afterRoot computeLeft
def afterRight : Finset Object := next afterLeft computeRight
def afterEviction : Finset Object := next afterRight (evict root)
def afterTarget : Finset Object := next afterEviction computeTarget

def witnessThree : (graph 3).Path ∅ afterTarget :=
  .cons (load root) (by decide)
    (.cons computeLeft (by decide)
      (.cons computeRight (by decide)
        (.cons (evict root) (by decide) (.cons computeTarget (by decide) (.nil _)))))

def witnessTwo : (graph 2).Path ∅ (next ∅ (load target)) :=
  .cons (load target) (by decide) (.nil _)

theorem explicit_witness_states :
    [∅, afterRoot, afterLeft, afterRight, afterEviction, afterTarget] =
      [∅, {root}, {root, left}, {root, left, right}, {left, right}, {left, right, target}] :=
  by decide

theorem witness_costs : witnessThree.cost = 7 ∧ witnessTwo.cost = 9 := by
  norm_num [witnessThree, witnessTwo, PhysicalGraph.Path.cost, graph, actionCost, loadCost]

def materializationCosts (capacity : ℕ) : Set ℝ :=
  {r | ∃ c : Finset Object, target ∈ c ∧ ∃ p : (graph capacity).Path ∅ c, p.cost = r}

/-- C82(a): exact cardinalities, disappearance of the conjunctive edge, both attained optima,
and the strict error from independently counting the two shared-root branches. -/
theorem c82a_shared_diamond_capacity_phase_transition :
    (configurations 3).card = 15 ∧ (edges 3).card = 63 ∧
      IsLeast (materializationCosts 3) 7 ∧
      (configurations 2).card = 11 ∧ (edges 2).card = 34 ∧
      ((edges 2).filter (fun p => p.2 = computeTarget)).card = 0 ∧
      IsLeast (materializationCosts 2) 9 ∧ (5 + 5 + 1 : ℝ) = 11 ∧ (7 : ℝ) < 11 := by
  refine ⟨configuration_counts.1, edge_counts.1, ?_, configuration_counts.2,
    edge_counts.2, computeTarget_edge_count_at_two, ?_, by norm_num, by norm_num⟩
  · constructor
    · exact ⟨afterTarget, by decide, witnessThree, witness_costs.1⟩
    · rintro r ⟨c, hc, p, rfl⟩
      exact materialize_lower_seven p hc
  · constructor
    · exact ⟨next ∅ (load target), by decide, witnessTwo, witness_costs.2⟩
    · rintro r ⟨c, hc, p, rfl⟩
      exact materialize_lower_nine p hc

/-- The graph restricted to the legal configuration domain; the raw successor is shared
with `graph`, and a rejected peak cannot create an edge in this restricted graph. -/
abbrev BoundedConfiguration (capacity : ℕ) := {c : Finset Object // c.card ≤ capacity}

def boundedGraph (capacity : ℕ) : PhysicalGraph (BoundedConfiguration capacity) Action where
  precondition c a := (graph capacity).precondition c.1 a
  decidablePrecondition c a := (graph capacity).decidablePrecondition c.1 a
  successor c a := if h : (next c.1 a).card ≤ capacity then ⟨next c.1 a, h⟩ else c
  cost c a := (graph capacity).cost c.1 a
  cost_nonneg c a := (graph capacity).cost_nonneg c.1 a
  peak c a := (graph capacity).peak c.1 a
  capacity := capacity

def boundedEdges (capacity : ℕ) : Finset (BoundedConfiguration capacity × Action) :=
  Finset.univ.filter (fun p => (boundedGraph capacity).Legal p.1 p.2)

theorem bounded_graph_counts :
    Fintype.card (BoundedConfiguration 3) = 15 ∧ (boundedEdges 3).card = 63 ∧
      Fintype.card (BoundedConfiguration 2) = 11 ∧ (boundedEdges 2).card = 34 := by decide

theorem bounded_computeTarget_count_at_two :
    ((boundedEdges 2).filter (fun p => p.2 = computeTarget)).card = 0 := by decide

def follow {C A : Type*} (G : PhysicalGraph C A) (c : C) :
    List A → Σ z, G.Path c z
  | [] => ⟨c, .nil c⟩
  | a :: actions =>
      if h : G.Legal c a then
        let rest := follow G (G.successor c a) actions
        ⟨rest.1, .cons a h rest.2⟩
      else follow G c actions

def rebuildingActions {M : ℕ} (targetConfig : BoundedConfiguration M) : List Action :=
  [evict root, evict left, evict right, evict target] ++
    ([root, left, right, target].filter (fun o => o ∈ targetConfig.1)).map load

set_option maxHeartbeats 2000000 in
theorem rebuilding_reaches_three : ∀ c z : BoundedConfiguration 3,
    (follow (boundedGraph 3) c (rebuildingActions z)).1 = z := by decide

set_option maxHeartbeats 2000000 in
theorem rebuilding_reaches_two : ∀ c z : BoundedConfiguration 2,
    (follow (boundedGraph 2) c (rebuildingActions z)).1 = z := by decide

theorem bounded_connected_three : (boundedGraph 3).StronglyConnected := by
  intro c z
  have h := rebuilding_reaches_three c z
  rw [← h]
  exact ⟨(follow (boundedGraph 3) c (rebuildingActions z)).2⟩

theorem bounded_connected_two : (boundedGraph 2).StronglyConnected := by
  intro c z
  have h := rebuilding_reaches_two c z
  rw [← h]
  exact ⟨(follow (boundedGraph 2) c (rebuildingActions z)).2⟩

theorem bounded_potential_three : ∀ c : BoundedConfiguration 3, ∀ a : Action,
    (boundedGraph 3).Legal c a →
      lowerSeven ((boundedGraph 3).successor c a).1 ≤ lowerSeven c.1 + actionCost a := by decide

theorem bounded_potential_two : ∀ c : BoundedConfiguration 2, ∀ a : Action,
    (boundedGraph 2).Legal c a →
      lowerNine ((boundedGraph 2).successor c a).1 ≤ lowerNine c.1 + actionCost a := by decide

def boundedEmpty (M : ℕ) : BoundedConfiguration M := ⟨∅, by simp⟩

def boundedAfterRoot := (boundedGraph 3).successor (boundedEmpty 3) (load root)
def boundedAfterLeft := (boundedGraph 3).successor boundedAfterRoot computeLeft
def boundedAfterRight := (boundedGraph 3).successor boundedAfterLeft computeRight
def boundedAfterEviction := (boundedGraph 3).successor boundedAfterRight (evict root)
def boundedAfterTarget := (boundedGraph 3).successor boundedAfterEviction computeTarget

def boundedPathThree : (boundedGraph 3).Path (boundedEmpty 3) boundedAfterTarget :=
  .cons (load root) (by decide)
    (.cons computeLeft (by decide) (.cons computeRight (by decide)
      (.cons (evict root) (by decide) (.cons computeTarget (by decide) (.nil _)))))

def boundedWitnessThree : Σ z, (boundedGraph 3).Path (boundedEmpty 3) z :=
  ⟨boundedAfterTarget, boundedPathThree⟩

def boundedWitnessTwo := follow (boundedGraph 2) (boundedEmpty 2) [load target]

theorem bounded_witness_costs : boundedWitnessThree.2.cost = 7 ∧ boundedWitnessTwo.2.cost = 9 := by
  constructor
  · change boundedPathThree.cost = 7
    norm_num [boundedPathThree, PhysicalGraph.Path.cost, boundedGraph, graph, actionCost, loadCost]
  · change (9 + 0 : ℝ) = 9
    norm_num

theorem bounded_shortest_materialization_three :
    IsLeast {r : ℝ | ∃ c : BoundedConfiguration 3, target ∈ c.1 ∧
      (boundedGraph 3).distance bounded_connected_three (boundedEmpty 3) c = r} 7 := by
  have hl : ∀ c : BoundedConfiguration 3, target ∈ c.1 →
      7 ≤ (boundedGraph 3).distance bounded_connected_three (boundedEmpty 3) c := by
    intro c hc
    have h := potential_path (boundedGraph 3) (fun c => (lowerSeven c.1 : ℝ)) (by
      intro c a ha
      change (lowerSeven ((boundedGraph 3).successor c a).1 : ℝ) ≤ (lowerSeven c.1 : ℝ) + (actionCost a : ℝ)
      exact_mod_cast bounded_potential_three c a ha)
      ((boundedGraph 3).shortest bounded_connected_three (boundedEmpty 3) c)
    simpa [lowerSeven, hc, boundedEmpty, PhysicalGraph.distance] using h
  refine ⟨?_, ?_⟩
  · refine ⟨boundedWitnessThree.1, by decide, le_antisymm ?_ (hl _ (by decide))⟩
    exact ((boundedGraph 3).distance_le_path bounded_connected_three boundedWitnessThree.2).trans
      bounded_witness_costs.1.le
  · rintro r ⟨c, hc, rfl⟩
    exact hl c hc

theorem bounded_shortest_materialization_two :
    IsLeast {r : ℝ | ∃ c : BoundedConfiguration 2, target ∈ c.1 ∧
      (boundedGraph 2).distance bounded_connected_two (boundedEmpty 2) c = r} 9 := by
  have hl : ∀ c : BoundedConfiguration 2, target ∈ c.1 →
      9 ≤ (boundedGraph 2).distance bounded_connected_two (boundedEmpty 2) c := by
    intro c hc
    have h := potential_path (boundedGraph 2) (fun c => (lowerNine c.1 : ℝ)) (by
      intro c a ha
      change (lowerNine ((boundedGraph 2).successor c a).1 : ℝ) ≤ (lowerNine c.1 : ℝ) + (actionCost a : ℝ)
      exact_mod_cast bounded_potential_two c a ha)
      ((boundedGraph 2).shortest bounded_connected_two (boundedEmpty 2) c)
    simpa [lowerNine, hc, boundedEmpty, PhysicalGraph.distance] using h
  refine ⟨?_, ?_⟩
  · refine ⟨boundedWitnessTwo.1, by decide, le_antisymm ?_ (hl _ (by decide))⟩
    exact ((boundedGraph 2).distance_le_path bounded_connected_two boundedWitnessTwo.2).trans
      bounded_witness_costs.2.le
  · rintro r ⟨c, hc, rfl⟩
    exact hl c hc

end SharedDiamond

namespace OneWayEviction

/-- Three residency levels. Dropping a level is free; rebuilding each lost level costs one. -/
def directed : DirectedDistance (Fin 3) where
  d x y := (y.val - x.val : ℕ)
  nonneg _ _ := Nat.cast_nonneg _
  self x := by simp
  triangle x y z := by fin_cases x <;> fin_cases y <;> fin_cases z <;> norm_num

def graph : PhysicalGraph (Fin 3) (Fin 3) where
  precondition _ _ := True
  decidablePrecondition _ _ := inferInstance
  successor _ a := a
  cost := directed.d
  cost_nonneg := directed.nonneg
  peak _ _ := 0
  capacity := 1

theorem connected : graph.StronglyConnected := by
  intro x y
  exact ⟨.cons y ⟨trivial, by change (0 : ℕ) ≤ 1; norm_num⟩ (.nil y)⟩

theorem directed_le_path {x y : Fin 3} (p : graph.Path x y) : directed.d x y ≤ p.cost := by
  induction p with
  | nil x => simp [PhysicalGraph.Path.cost, directed.self]
  | @cons x y a ha p ih =>
    change directed.d x y ≤ directed.d x a + p.cost
    change directed.d a y ≤ p.cost at ih
    linarith [directed.triangle x a y]

theorem physical_distance (x y : Fin 3) : graph.distance connected x y = directed.d x y := by
  apply le_antisymm
  · have h := graph.distance_le_path connected
      (PhysicalGraph.Path.cons y ⟨trivial, by change (0 : ℕ) ≤ 1; norm_num⟩ (.nil y) : graph.Path x y)
    simpa [PhysicalGraph.Path.cost, graph] using h
  · exact directed_le_path _

theorem strictly_one_way_zero : graph.distance connected 2 1 = 0 ∧
    graph.distance connected 1 2 = 1 := by
  rw [physical_distance, physical_distance]
  norm_num [directed]

def request (required : Fin 3) : PhysicalTask graph where
  Implementation := PUnit
  finiteImplementation := inferInstance
  nonemptyImplementation := inferInstance
  location _ := required
  cost _ := 1
  cost_nonneg _ := by norm_num
  implementationPath _ := .nil required
  fee _ := 1
  fee_nonneg _ := by norm_num
  peak _ := 0
  peak_safe _ := by decide
  cost_exact _ := by simp [PhysicalGraph.Path.cost]

theorem request_serviceCost (required : Fin 3) : (request required).serviceCost required = 1 := by
  obtain ⟨i, _, hc⟩ := (request required).serviceCost_attained
    (show (request required).Feasible required from ⟨PUnit.unit, rfl⟩)
  exact hc.symm

theorem physical_three_task_optimum :
    PhysicalExecution.physicalOpt graph [request 1, request 2, request 0] 2 = 4 := by
  rw [PhysicalExecution.thmJ2_physical_exec_eq_task_system graph connected]
  have h : ∀ p : PhysicalExecution.Configurations graph [request 1, request 2, request 0],
      PhysicalExecution.configurationCost graph (graph.distance connected)
        [request 1, request 2, request 0] 2 p = 4 := by
    rintro ⟨⟨x, hx⟩, ⟨⟨y, hy⟩, ⟨⟨z, hz⟩, rest⟩⟩⟩
    obtain ⟨i, hi⟩ := hx
    obtain ⟨j, hj⟩ := hy
    obtain ⟨k, hk⟩ := hz
    have hx' : x = 1 := hi.symm
    have hy' : y = 2 := hj.symm
    have hz' : z = 0 := hk.symm
    simp only [PhysicalExecution.configurationCost]
    rw [hx', hy', hz']
    norm_num [PhysicalExecution.configurationCost, physical_distance, request_serviceCost, directed]
  exact h _

theorem quotient_mk_injective : Function.Injective (Quotient.mk directed.zeroSetoid) := by
  intro x y h
  have hz := Quotient.exact h
  change directed.d x y = 0 ∧ directed.d y x = 0 at hz
  fin_cases x <;> fin_cases y <;> simp_all [directed]

noncomputable def quotientEquiv : Fin 3 ≃ directed.ZeroQuotient :=
  Equiv.ofBijective (Quotient.mk directed.zeroSetoid)
    ⟨quotient_mk_injective, Quotient.mk_surjective⟩

theorem quotient_card : Fintype.card directed.ZeroQuotient = 3 := by
  rw [← Fintype.card_congr quotientEquiv]
  rfl

theorem diameter_exact : directed.diameter = 2 := by
  apply le_antisymm
  · apply DirectedDistance.diameter_le
    intro x y
    fin_cases x <;> fin_cases y <;> norm_num [directed]
  · simpa [directed] using directed.le_diameter 0 2

def tasks (n : ℕ) : ServiceTask directed.ZeroQuotient :=
  ((request (if n = 0 then 1 else if n = 1 then 2 else 0)).toServiceTask).quotient directed

def initial : directed.ZeroQuotient := Quotient.mk _ 2

/-- The same nondegenerate instance has 3 quotient states, a free strictly one-way edge,
and invokes the general J4.1 and J3 theorems for three actual catalog tasks. -/
theorem positive_joint_instance :
    PhysicalExecution.physicalOpt graph [request 1, request 2, request 0] 2 = 4 ∧
      graph.distance connected 2 1 = 0 ∧ graph.distance connected 1 2 = 1 ∧
      Fintype.card directed.ZeroQuotient = 3 ∧
      directed.physicalAlgorithmCost initial tasks 3 ≤
        15 * directed.directedOpt initial tasks 3 + 36 := by
  refine ⟨physical_three_task_optimum, strictly_one_way_zero.1,
    strictly_one_way_zero.2, quotient_card, ?_⟩
  have h := directed.thmJ3_support_wfa_directed_competitive_bound initial tasks 3
  rw [quotient_card, diameter_exact] at h
  norm_num at h ⊢
  exact h

theorem positive_reverse_path_instance {x z : directed.ZeroQuotient}
    (p : MoveSequence directed.ZeroQuotient x z) :
    p.reverseWeight directed.quotientDirectedDistance ≤ 2 * p.weight directed.quotientDistance + 4 := by
  have h := (directed.lemJ4_1_zero_quotient_and_reverse_path_bound initial tasks 3).2.1 x z p
  rw [quotient_card, diameter_exact] at h
  norm_num at h ⊢
  exact h

end OneWayEviction

export PhysicalExecution (thmJ2_physical_exec_eq_task_system thmJ3_physical_implementation)
export DirectedDistance
  (lemJ4_1_zero_quotient_and_reverse_path_bound thmJ3_support_wfa_directed_competitive_bound)
export SharedDiamond (c82a_shared_diamond_capacity_phase_transition)

#print axioms PhysicalGraph.shortest_attained
#print axioms PhysicalExecution.thmJ2_physical_exec_eq_task_system
#print axioms DirectedDistance.lemJ4_1_zero_quotient_and_reverse_path_bound
#print axioms PhysicalExecution.thmJ3_physical_implementation
#print axioms DirectedDistance.absorbed_control_accounted_bound
#print axioms ServiceMetric.minimum_service_register_bound
#print axioms SupportNecessity.non_support_tie_counterexample
#print axioms SharedDiamond.c82a_shared_diamond_capacity_phase_transition
#print axioms SharedDiamond.bounded_shortest_materialization_three
#print axioms SharedDiamond.bounded_shortest_materialization_two
#print axioms OneWayEviction.positive_joint_instance

end AlayaFormal.JointExecution
