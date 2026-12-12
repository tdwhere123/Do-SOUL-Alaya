module

public import AlayaFormal.Stage4Reconstruction.WholeResourceComposition
public import AlayaFormal.JointExecution.ExecutableSemanticKernel
public import AlayaFormal.Stage5FrontierClosures.CapacitatedSubgraphSelection

@[expose] public section

namespace AlayaFormal.Stage5FrontierClosures.ThreeResourceParetoTightness

open Finset

abbrev Bit := ZMod 2
abbrev Bits (n : ℕ) := Fin n → Bit
abbrev Edge (n : ℕ) := Fin n × Bool
abbrev Input (n : ℕ) := Edge n → Bit

variable {n M O C : ℕ}

def pack (U V : Bits n) : Input n := fun (i, side) => if side then V i else U i

def target (w : Input n) (j : Fin n) : Bit := w (j, false) + w (j, true)

structure Literal (n : ℕ) where
  offset : Bit
  wire : Option (Edge n)

def Literal.eval (l : Literal n) (w : Input n) : Bit :=
  l.offset + l.wire.elim 0 w

def row (j : Fin n) (l : Literal n) : Input n →ₗ[Bit] Bit where
  toFun w := target w j - l.wire.elim 0 w
  map_add' x y := by cases l.wire <;> simp [target] <;> ring
  map_smul' r x := by cases l.wire <;> simp [target] <;> ring

/-! ## T1. Affine equations of a control leaf

A literal may even choose an edge outside the read set here. This relaxation
strengthens the lower bound. A nonzero relation would cover twice as many
independent coordinate probes as there are active rows. -/

theorem t1_f2_full_rank_linear_independent (S : Finset (Fin n)) (L : Fin n → Literal n) :
    LinearIndependent Bit (fun j : S => row j.val (L j)) := by
  rw [Fintype.linearIndependent_iff]
  intro a ha i
  by_contra hi
  let J := univ.filter (fun j : S => a j ≠ 0)
  let pick := fun j : S => (L j).wire.getD (j.val, false)
  have incl : (J.image Subtype.val) ×ˢ (univ : Finset Bool) ⊆ J.image pick := by
    rintro ⟨j, b⟩ h
    obtain ⟨q, hq, rfl⟩ := mem_image.mp (mem_product.mp h).1
    by_contra hm
    let w : Input n := Pi.single (q.val, b) 1
    have no : ∀ p ∈ J, (L p).wire.elim (0 : Bit) w = 0 := by
      intro p hp
      have ne : pick p ≠ (q.val, b) := fun he => hm (mem_image.mpr ⟨p, hp, he⟩)
      cases he : (L p).wire with
      | none => rfl
      | some e =>
        have ne' : e ≠ (q.val, b) := by simpa [pick, he] using ne
        simp [w, ne']
    have e := LinearMap.congr_fun ha w
    simp only [LinearMap.sum_apply, LinearMap.smul_apply, LinearMap.zero_apply] at e
    rw [sum_eq_single q] at e
    · have one : target w q.val = 1 := by cases b <;> simp [target, w]
      change a q • (target w q.val - (L q).wire.elim 0 w) = 0 at e
      exact (mem_filter.mp hq).2 (by simpa [one, no q hq] using e)
    · intro p _ hpq
      by_cases hp : a p = 0
      · rw [hp, zero_smul]
      have ne : p.val ≠ q.val := fun h' => hpq (Subtype.ext h')
      change a p • (target w p.val - (L p).wire.elim 0 w) = 0
      rw [no p (mem_filter.mpr ⟨mem_univ _, hp⟩)]
      simp [target, w, ne]
    · simp
  have bound := (card_le_card incl).trans card_image_le
  rw [card_product, card_image_of_injective _ Subtype.val_injective, card_univ,
    Fintype.card_bool] at bound
  have pos : 0 < J.card := card_pos.mpr ⟨i, mem_filter.mpr ⟨mem_univ _, hi⟩⟩
  omega

private theorem dualExpansion {ι : Type} [Fintype ι] [DecidableEq ι]
    (f : Module.Dual Bit (ι → Bit)) (x : ι → Bit) :
    f x = ∑ j, f (Pi.single j 1) * x j := by
  have splitX : (∑ j, x j • (Pi.single j 1 : ι → Bit)) = x := by
    funext i
    simp [Pi.single_apply]
  calc
    f x = f (∑ j, x j • (Pi.single j 1 : ι → Bit)) := congrArg f splitX.symm
    _ = _ := by simp [map_sum, mul_comm]

private theorem rowsOnto (S : Finset (Fin n)) (L : Fin n → Literal n) :
    Function.Surjective (LinearMap.pi (fun j : S => row j.val (L j))) := by
  rw [← LinearMap.dualMap_injective_iff]
  intro f g h
  have lin := Fintype.linearIndependent_iff.mp (t1_f2_full_rank_linear_independent S L)
  have rel : (∑ j : S, (f (Pi.single j 1) - g (Pi.single j 1)) • row j.val (L j)) = 0 := by
    apply LinearMap.ext
    intro x
    have hx := LinearMap.congr_fun h x
    rw [LinearMap.dualMap_apply, LinearMap.dualMap_apply, dualExpansion, dualExpansion g] at hx
    simp only [LinearMap.sum_apply, LinearMap.smul_apply, smul_eq_mul, sub_mul,
      sum_sub_distrib, LinearMap.zero_apply]
    exact sub_eq_zero.mpr hx
  apply LinearMap.ext
  intro x
  rw [dualExpansion, dualExpansion g]
  exact sum_congr rfl fun j _ => congrArg (· * x j) (sub_eq_zero.mp (lin _ rel j))

def matchesOn (S : Finset (Fin n)) (L : Fin n → Literal n) (w : Input n) : Prop :=
  ∀ j ∈ S, target w j = (L j).eval w

open scoped Classical in
theorem t1_f2_solution_card_eq (S : Finset (Fin n)) (L : Fin n → Literal n) :
    (univ.filter (matchesOn S L)).card = 2 ^ (2 * n - S.card) := by
  let A : Input n →ₗ[Bit] (S → Bit) := LinearMap.pi fun j : S => row j.val (L j)
  have surj : Function.Surjective A := rowsOnto S L
  obtain ⟨v, hv⟩ := surj (fun j : S => (L j).offset)
  have dim := A.finrank_range_add_finrank_ker
  rw [LinearMap.range_eq_top.mpr surj, finrank_top, Module.finrank_pi,
    Module.finrank_pi, Fintype.card_coe] at dim
  simp only [Edge, Fintype.card_prod, Fintype.card_fin, Fintype.card_bool] at dim
  have eqv : (↥(LinearMap.ker A)) ≃ {w // matchesOn S L w} := by
    refine Equiv.subtypeEquiv (Equiv.addRight v) ?_
    intro w
    have eqn : A (w + v) = (fun j : S => (L j).offset) ↔ w ∈ LinearMap.ker A := by
      rw [map_add, hv, LinearMap.mem_ker, add_eq_right]
    rw [← eqn]
    change _ ↔ matchesOn S L (w + v)
    simp only [funext_iff, Subtype.forall, matchesOn, A, LinearMap.pi_apply, row,
      LinearMap.coe_mk, AddHom.coe_mk, sub_eq_iff_eq_add, Literal.eval]
  rw [← Fintype.card_subtype, ← Fintype.card_congr eqv, Module.card_eq_pow_finrank (K := Bit),
    ZMod.card]
  congr 1
  omega

/-! ## Finite uniform partition entropy

Use natural logarithms and keep the factor log 2 on both sides. This also
handles impossible transcripts: their mass and entropy contribution are zero. -/

noncomputable section

variable {α β : Type} [Fintype α] [Fintype β]

def mean (f : α → ℝ) := (∑ x, f x) / Fintype.card α

theorem mean_const [Nonempty α] (r : ℝ) : mean (fun _ : α => r) = r := by
  have hp : (Fintype.card α : ℝ) ≠ 0 := by positivity
  simp [mean, mul_div_cancel_left₀ _ hp]

theorem mean_mono {f g : α → ℝ} (h : ∀ a, f a ≤ g a) : mean f ≤ mean g :=
  div_le_div_of_nonneg_right (sum_le_sum fun i _ => h i) (by positivity)

theorem mean_bound [Nonempty α] {f : α → ℝ} {b : ℝ} (h : ∀ a, f a ≤ b) :
    mean f ≤ b := (mean_mono h).trans_eq (mean_const b)

theorem mean_witness [Nonempty α] {f : α → ℝ} {b : ℝ} (h : mean f ≤ b) :
    ∃ a, f a ≤ b := by
  have hp : (0 : ℝ) < Fintype.card α := by positivity
  have hs : ∑ a, f a ≤ ∑ _a : α, b := by
    simpa [mul_comm] using (div_le_iff₀ hp).mp h
  obtain ⟨a, _, ha⟩ := exists_le_of_sum_le univ_nonempty hs
  exact ⟨a, ha⟩

variable [DecidableEq β]

def fiber (T : α → β) (t : β) := univ.filter (fun x => T x = t)

private theorem partition (T : α → β) (f : β → ℝ) :
    ∑ t, ((fiber T t).card : ℝ) * f t = ∑ x, f (T x) := by
  rw [← sum_fiberwise univ T (fun x => f (T x))]
  apply sum_congr rfl
  intro t _
  calc
    _ = ∑ _x ∈ fiber T t, f t := by simp
    _ = _ := sum_congr rfl fun x hx => congrArg f (mem_filter.mp hx).2.symm

theorem t1_finite_shannon [Nonempty α] (T : α → β) (B : ℕ)
    (ht : Fintype.card β = 2 ^ B) :
    mean (fun x => Real.log ((Fintype.card α : ℝ) / (fiber T (T x)).card)) ≤
      B * Real.log 2 := by
  let N : ℝ := Fintype.card α
  have hn : 0 < N := by unfold N; positivity
  let D : ℝ := 2 ^ B
  have hd : 0 < D := by unfold D; positivity
  have cell (a : ℝ) (ha : 0 ≤ a) :
      a * Real.log (N / a) ≤ N / D - a + a * Real.log D := by
    rcases ha.eq_or_lt with h | h
    · rw [← h]; simp [div_nonneg hn.le hd.le]
    have key := mul_le_mul_of_nonneg_left
      (Real.log_le_sub_one_of_pos (div_pos (div_pos hn h) hd)) ha
    rw [Real.log_div (div_pos hn h).ne' hd.ne'] at key
    have id : a * (N / a / D - 1) = N / D - a := by field_simp
    rw [id] at key
    linarith
  have total : ∑ t, ((fiber T t).card : ℝ) = N := by
    simpa [N] using partition T (fun _ => 1)
  unfold mean
  rw [div_le_iff₀ hn, ← partition T (fun t => Real.log (N / (fiber T t).card))]
  refine (sum_le_sum (fun t _ => cell (fiber T t).card (by positivity))).trans_eq ?_
  rw [sum_add_distrib, sum_sub_distrib, ← sum_mul, total, sum_const, card_univ,
    nsmul_eq_mul, ht, Nat.cast_pow, Nat.cast_ofNat]
  change D * (N / D) - N + N * Real.log D = _ * N
  rw [mul_div_cancel₀ _ hd.ne', show Real.log D = B * Real.log 2 from Real.log_pow _ _]
  ring

theorem t1_partition_bound {B N : ℕ} (T : α → β) (k : α → ℕ)
    (ha : Fintype.card α = 2 ^ N) (ht : Fintype.card β = 2 ^ B)
    (small : ∀ x, (fiber T (T x)).card * 2 ^ k x ≤ 2 ^ N) :
    mean (fun x => (k x : ℝ)) ≤ B := by
  have : Nonempty α := Fintype.card_pos_iff.mp (by rw [ha]; positivity)
  have hlog : 0 < Real.log 2 := Real.log_pos (by norm_num)
  apply (mul_le_mul_iff_left₀ hlog).mp
  have scale (f : α → ℝ) : mean f * Real.log 2 = mean (fun x => f x * Real.log 2) := by
    unfold mean
    rw [← sum_mul, div_mul_eq_mul_div]
  rw [scale]
  refine (mean_mono ?_).trans (t1_finite_shannon T B ht)
  intro x
  rw [← Real.log_pow]
  apply Real.log_le_log (by positivity)
  have hx : x ∈ fiber T (T x) := mem_filter.mpr ⟨mem_univ _, rfl⟩
  have hp := card_pos.mpr ⟨x, hx⟩
  rw [le_div_iff₀ (by positivity), mul_comm, ha]
  exact_mod_cast small x

end

/-! ## The archive and adaptive protocols -/

def partner (i : Fin n) : Fin n :=
  if i.val % 2 = 0 then
    if h : i.val + 1 < n then ⟨i.val + 1, h⟩ else i
  else ⟨i.val - 1, by omega⟩

theorem partner_involutive : Function.Involutive (@partner n) := by
  intro i
  apply Fin.ext
  simp only [partner]
  split_ifs <;> simp_all <;> omega

def pairing (n : ℕ) : Equiv.Perm (Fin n) :=
  ⟨partner, partner, partner_involutive, partner_involutive⟩

theorem t1_pairing_cycles :
    (∀ r : Fin (n / 2), pairing n ⟨2 * r.val, by omega⟩ =
      ⟨2 * r.val + 1, by omega⟩) ∧
    (∀ j : Fin n, pairing n j = j ↔ n % 2 = 1 ∧ j.val + 1 = n) := by
  constructor
  · intro r
    apply Fin.ext
    change (partner _).val = _
    unfold partner
    simp only
    split_ifs <;> simp <;> omega
  · intro j
    change partner j = j ↔ _
    rw [Fin.ext_iff]
    unfold partner
    split_ifs <;> simp <;> omega

abbrev Record := Bit × Bit × Bit
abbrev History (O : ℕ) := Fin O → Record
abbrev Control (M O C : ℕ) := Bits M × Bits O × Bits C
abbrev ReadKey (M O : ℕ) := Bits M × Bits O × Bits O

def archive (w : Input n) (i : Fin n) : Record :=
  (target w i, w (pairing n i, false), w (pairing n i, true))

def fetch (w : Input n) (i : Option (Fin n)) : Record := i.elim (0, 0, 0) (archive w)

/-- One tape for each fixed random seed. Unused slots read a dummy zero record.
The causal equations are a certificate for an executable history, allowing
reads to depend on all earlier records. For the converse we even allow each
paid output bit to be an arbitrary Boolean function of the entire history.
Issuance, free output routing and literal polarity (including constants)
depend solely on the charged transcript T = (summary, read heads, gates).
A raw edge may supply the selected wire's value, but cannot branch to flip
another literal's polarity. That would be an unpaid XOR, excluded by
the fixed-leaf restriction in `t1_unpaid_xor_rejected`. -/
structure Protocol (n M O C : ℕ) where
  summary : Input n → Bits M
  address : Bits M → History O → Fin O → Option (Fin n)
  causal : ∀ s a b i, (∀ k, k < i → a k = b k) → address s a i = address s b i
  history : Input n → History O
  reads : ∀ w i, history w i = fetch w (address (summary w) (history w) i)
  gates : Bits M → History O → Bits C
  issue : Control M O C → Finset (Fin n)
  output : Control M O C → Fin n → Literal n
  readable : ∀ w j e, (output (summary w, fun i => (history w i).1, gates (summary w)
    (history w)) j).wire = some e →
    ∃ i a, address (summary w) (history w) i = some a ∧ pairing n a = e.1

namespace Protocol

variable (p : Protocol n M O C)

def control (w : Input n) : Control M O C :=
  (p.summary w, fun i => (p.history w i).1, p.gates (p.summary w) (p.history w))

def key (w : Input n) : ReadKey M O :=
  (p.summary w, fun i => (p.history w i).1, fun i => (p.history w i).2.2)

def issued (w : Input n) := p.issue (p.control w)

theorem t1_charged_control_fixes_free_outputs {w v : Input n} (h : p.control w = p.control v) :
    p.issued w = p.issued v ∧ ∀ j,
      (p.output (p.control w) j).wire = (p.output (p.control v) j).wire ∧
      (p.output (p.control w) j).offset = (p.output (p.control v) j).offset := by
  simp [issued, h]

def Faithful : Prop := ∀ w, matchesOn (p.issued w) (p.output (p.control w)) w

def correct (w : Input n) : Prop := matchesOn univ (p.output (p.control w)) w

theorem replay {U V W : Bits n} (h : p.key (pack U V) = p.key (pack U W)) :
    p.history (pack U V) = p.history (pack U W) := by
  obtain ⟨hs, hx, hv⟩ := Prod.mk.inj h |>.imp_right Prod.mk.inj
  funext i
  induction i using WellFoundedLT.induction with
  | ind i ih =>
    refine Prod.ext (congrFun hx i) (Prod.ext ?_ (congrFun hv i))
    have route := p.causal (p.summary (pack U V)) _ _ i ih
    rw [p.reads, p.reads (pack U W) i, route, hs]
    cases p.address (p.summary (pack U W)) (p.history (pack U W)) i <;> rfl

theorem t1_fixed_U_leaves (U : Bits n) :
    (univ.image (fun V => p.key (pack U V))).card ≤ 2 ^ (M + 2 * O) := by
  refine (card_le_univ _).trans_eq ?_
  simp [ReadKey, Bits, Bit, ZMod.card, two_mul, pow_add]

theorem replay_outputs {U V W : Bits n} (h : p.key (pack U V) = p.key (pack U W)) :
    p.control (pack U V) = p.control (pack U W) ∧
    ∀ j, (p.output (p.control (pack U V)) j).eval (pack U V) =
      (p.output (p.control (pack U W)) j).eval (pack U W) := by
  have hs : p.summary (pack U V) = p.summary (pack U W) := congrArg Prod.fst h
  have hr := p.replay h
  have hc : p.control (pack U V) = p.control (pack U W) := by rw [control, control, hs, hr]
  refine ⟨hc, fun j => ?_⟩
  rw [← hc, Literal.eval, Literal.eval]
  cases hw : (p.output (p.control (pack U V)) j).wire with
  | none => rfl
  | some e =>
    obtain ⟨i, a, ha, he⟩ := p.readable _ j e hw
    have eq := congrFun hr i
    have hb := ha
    rw [hs, hr] at hb
    rw [p.reads, p.reads (pack U W) i, ha, hb] at eq
    have hv : V (pairing n a) = W (pairing n a) := congrArg (fun r : Record => r.2.2) eq
    rw [he] at hv
    rcases e with ⟨j, b⟩
    cases b
    · rfl
    · exact congrArg (_ + ·) hv

theorem read_fiber (U : Bits n) (t : ReadKey M O) (S : Finset (Fin n))
    (A : Finset (Bits n)) (keyed : ∀ V ∈ A, p.key (pack U V) = t)
    (ok : ∀ V ∈ A, matchesOn S (p.output (p.control (pack U V))) (pack U V)) :
    A.card ≤ 2 ^ (n - S.card) := by
  let restrictV : Bits n → ({j // j ∉ S} → Bit) := fun V j => V j
  have inj : Set.InjOn restrictV A := by
    intro V hV W hW h
    have eq := (p.replay_outputs ((keyed V hV).trans (keyed W hW).symm)).2
    funext j
    by_cases hj : j ∈ S
    · have r := (ok V hV j hj).trans ((eq j).trans (ok W hW j hj).symm)
      exact add_left_cancel (show U j + V j = U j + W j from r)
    · exact congrFun h ⟨j, hj⟩
  rw [← card_image_of_injOn inj]
  refine (card_le_univ _).trans_eq ?_
  rw [Fintype.card_fun, Fintype.card_subtype_compl (· ∈ S), Fintype.card_coe,
    Fintype.card_fin, ZMod.card]

open scoped Classical in
theorem control_fiber (t : Control M O C) (S : Finset (Fin n)) (A : Finset (Input n))
    (keyed : ∀ w ∈ A, p.control w = t)
    (ok : ∀ w ∈ A, matchesOn S (p.output (p.control w)) w) :
    A.card ≤ 2 ^ (2 * n - S.card) := by
  rw [← t1_f2_solution_card_eq S (p.output t)]
  exact card_le_card fun w hw =>
    mem_filter.mpr ⟨mem_univ _, by rw [← keyed w hw]; exact ok w hw⟩

end Protocol

def splitInput (n : ℕ) : Bits n × Bits n ≃ Input n where
  toFun uv := pack uv.1 uv.2
  invFun w := (fun j => w (j, false), fun j => w (j, true))
  left_inv _ := rfl
  right_inv w := by funext ⟨j, b⟩; cases b <;> rfl

theorem bitsCard : Fintype.card (Bits n) = 2 ^ n := by
  simp [Bits, Bit, ZMod.card]

theorem inputCard : Fintype.card (Input n) = 2 ^ (2 * n) := by
  rw [← Fintype.card_congr (splitInput n), Fintype.card_prod, bitsCard, two_mul, pow_add]

/-- The one-wire restriction matters already at n = 1. Copying two
unmetered wires into an XOR would make every input a solution. -/
theorem t1_unpaid_xor_rejected (L : Fin 1 → Literal 1) :
    (∃ w, ¬ matchesOn univ L w) ∧
    ∀ w : Input 1, target w 0 = w (0,false) + w (0,true) := by
  classical
  refine ⟨?_, fun _ => rfl⟩
  by_contra! h
  have bound := t1_f2_solution_card_eq univ L
  have all : univ.filter (matchesOn univ L) = univ := filter_true_of_mem (fun w _ => h w)
  rw [all, card_univ, inputCard] at bound
  norm_num at bound

theorem mean_pack (f : Input n → ℝ) :
    mean f = mean (fun U => mean (fun V => f (pack U V))) := by
  unfold mean
  rw [← Equiv.sum_comp (splitInput n) f, Fintype.sum_prod_type, ← sum_div,
    ← Fintype.card_congr (splitInput n), Fintype.card_prod, Nat.cast_mul]
  change (∑ x, ∑ y, f (pack x y)) / ((Fintype.card (Bits n) : ℝ) * Fintype.card (Bits n)) = _
  ring

def capacity (n M O C : ℕ) := min n (M + O + min O C)

theorem capacity_eq : capacity n M O C = min n (min (M + 2 * O) (M + O + C)) := by
  unfold capacity
  omega

theorem keyCard : Fintype.card (ReadKey M O) = 2 ^ (M + 2 * O) := by
  rw [Fintype.card_prod, Fintype.card_prod, bitsCard, bitsCard, two_mul, pow_add, pow_add]

theorem controlCard : Fintype.card (Control M O C) = 2 ^ (M + O + C) := by
  simp only [Control, Fintype.card_prod, bitsCard, pow_add, mul_assoc]

noncomputable section

namespace Protocol

variable (p : Protocol n M O C)

def count (w : Input n) : ℝ := (p.issued w).card

theorem information (ok : p.Faithful) : mean p.count ≤ (↑(M + 2 * O : ℕ) : ℝ) := by
  rw [mean_pack]
  apply mean_bound
  intro U
  let T := fun V => p.key (pack U V)
  refine t1_partition_bound T (fun V => (p.issued (pack U V)).card) bitsCard keyCard ?_
  intro V
  let S := p.issued (pack U V)
  have h := p.read_fiber U (T V) S (fiber T (T V))
    (fun _ hW => (mem_filter.mp hW).2) (by
      intro W hW
      have eq := (p.replay_outputs (U := U) (V := W) (W := V) (mem_filter.mp hW).2).1
      have hw := ok (pack U W)
      unfold issued at hw
      rw [eq] at hw
      rw [eq]
      exact hw)
  have hn : S.card ≤ n := (card_le_univ _).trans_eq (Fintype.card_fin _)
  refine (Nat.mul_le_mul_right (2 ^ S.card) h).trans_eq ?_
  rw [← pow_add, Nat.sub_add_cancel hn]

theorem computation (ok : p.Faithful) : mean p.count ≤ (↑(M + O + C : ℕ) : ℝ) := by
  refine t1_partition_bound p.control (fun w => (p.issued w).card) inputCard controlCard ?_
  intro w
  let S := p.issued w
  have h := p.control_fiber (p.control w) S (fiber p.control (p.control w))
    (fun _ hx => (mem_filter.mp hx).2) (by
      intro x hx
      have eq := (mem_filter.mp hx).2
      have hx' := ok x
      unfold issued at hx'
      rw [eq] at hx'
      rw [eq]
      exact hx')
  have hn : S.card ≤ n := (card_le_univ _).trans_eq (Fintype.card_fin _)
  refine (Nat.mul_le_mul_right (2 ^ S.card) h).trans_eq ?_
  rw [← pow_add, Nat.sub_add_cancel (by omega)]

end Protocol

open scoped Classical

def indicator {α : Type} (P : α → Prop) (x : α) : ℝ := if P x then 1 else 0

private theorem successCounting {α β : Type} [Fintype α] [Fintype β] [DecidableEq β]
    {u B : ℕ} (T : α → β) (P : α → Prop)
    (ha : Fintype.card α = 2 ^ (n + u)) (ht : Fintype.card β = 2 ^ B)
    (small : ∀ t, ((fiber T t).filter P).card ≤ 2 ^ u) :
    mean (indicator P) ≤ (2 : ℝ) ^ B / 2 ^ n := by
  have total : (∑ x, indicator P x) ≤ (2 : ℝ) ^ B * 2 ^ u := by
    rw [← sum_fiberwise univ T (indicator P)]
    calc
      _ ≤ ∑ _ : β, (2 : ℝ) ^ u := by
        apply sum_le_sum
        intro t _
        unfold indicator
        rw [sum_boole]
        exact_mod_cast small t
      _ = _ := by simp [ht]
  unfold mean
  rw [ha, Nat.cast_pow, Nat.cast_ofNat, pow_add, div_le_div_iff₀ (by positivity) (by positivity)]
  exact (mul_le_mul_of_nonneg_right total (by positivity)).trans_eq (by ring)

namespace Protocol

variable (p : Protocol n M O C)

theorem success : mean (indicator p.correct) ≤ (2 : ℝ) ^ capacity n M O C / 2 ^ n := by
  have info : mean (indicator p.correct) ≤ (2 : ℝ) ^ (M + 2 * O) / 2 ^ n := by
    rw [mean_pack]
    apply mean_bound
    intro U
    refine successCounting (u := 0) (fun V => p.key (pack U V))
      (fun V => p.correct (pack U V)) bitsCard keyCard ?_
    intro t
    have bound := p.read_fiber U t univ ((fiber (fun V => p.key (pack U V)) t).filter
      (fun V => p.correct (pack U V))) (fun _ h => (mem_filter.mp (mem_filter.mp h).1).2)
      (fun _ h => (mem_filter.mp h).2)
    simpa using bound
  have comp : mean (indicator p.correct) ≤ (2 : ℝ) ^ (M + O + C) / 2 ^ n := by
    refine successCounting (u := n) p.control p.correct (by rw [inputCard, two_mul]) controlCard ?_
    intro t
    have bound := p.control_fiber t univ ((fiber p.control t).filter p.correct)
      (fun _ h => (mem_filter.mp (mem_filter.mp h).1).2) (fun _ h => (mem_filter.mp h).2)
    simpa [two_mul] using bound
  rw [capacity_eq]
  rcases min_choice n (min (M + 2 * O) (M + O + C)) with h | h
  · rw [h, div_self (by positivity)]
    apply mean_bound
    intro w
    unfold indicator
    split <;> simp
  rw [h]
  rcases min_choice (M + 2 * O) (M + O + C) with e | e
  · rwa [e]
  · rwa [e]

end Protocol

/-! Finite random tapes may have arbitrary nonnegative real weights. A point
mass specializes the following bounds to every deterministic machine. -/

structure Mixture (ι : Type) [Fintype ι] (n M O C : ℕ) where
  run : ι → Protocol n M O C
  weight : ι → ℝ
  nonneg : ∀ i, 0 ≤ weight i
  mass : ∑ i, weight i = 1

variable {ι : Type} [Fintype ι] (p : Mixture ι n M O C)

def Mixture.Faithful := ∀ i, (p.run i).Faithful

def Mixture.avg (f : Protocol n M O C → Input n → ℝ) (w : Input n) :=
  ∑ i, p.weight i * f (p.run i) w

theorem Mixture.bound (f : Protocol n M O C → Input n → ℝ) {a : ℝ}
    (h : ∀ i, mean (f (p.run i)) ≤ a) : mean (p.avg f) ≤ a := by
  unfold mean Mixture.avg
  rw [sum_comm, sum_div]
  calc
    _ ≤ ∑ i, p.weight i * a := by
      apply sum_le_sum
      intro i _
      rw [← mul_sum, mul_div_assoc]
      exact mul_le_mul_of_nonneg_left (h i) (p.nonneg i)
    _ = a := by rw [← sum_mul, p.mass, one_mul]

theorem t1_information_conservation_bound (ok : p.Faithful) :
    mean (p.avg Protocol.count) ≤ M + 2 * (O : ℝ) := by
  apply p.bound
  intro i
  simpa using (p.run i).information (ok i)

theorem t1_compute_transcript_rank_bound (ok : p.Faithful) :
    mean (p.avg Protocol.count) ≤ M + (O : ℝ) + C := by
  apply p.bound
  intro i
  simpa using (p.run i).computation (ok i)

def regret (n M O C : ℕ) : ℝ := (n - (capacity n M O C : ℝ)) / n

def vectorRisk (n M O C : ℕ) : ℝ := 1 - ((2 : ℝ) ^ (n - capacity n M O C))⁻¹

def Mixture.abstention (w : Input n) := (n - p.avg Protocol.count w) / n

def Mixture.error (w : Input n) := 1 - p.avg (fun q => indicator q.correct) w

private theorem mean_sub {α : Type} [Fintype α] [Nonempty α] (a : ℝ) (f : α → ℝ) :
    mean (fun x => a - f x) = a - mean f := by
  have h := mean_const (α := α) a
  unfold mean at *
  rw [sum_sub_distrib, sub_div, h]

theorem t1_full_vector_error_lower :
    vectorRisk n M O C ≤ mean p.error ∧ ∃ w, vectorRisk n M O C ≤ p.error w := by
  have h := p.bound (fun q => indicator q.correct) (fun i => (p.run i).success)
  have hk : capacity n M O C ≤ n := min_le_left _ _
  have ratio : (2 : ℝ) ^ capacity n M O C / 2 ^ n = ((2 : ℝ) ^ (n - capacity n M O C))⁻¹ := by
    rw [pow_sub₀ (2 : ℝ) (by norm_num : (2 : ℝ) ≠ 0) hk, ← div_eq_mul_inv, inv_div]
  rw [ratio] at h
  obtain ⟨w, hw⟩ := mean_witness h
  refine ⟨?_, w, sub_le_sub_left hw _⟩
  unfold Mixture.error
  rw [mean_sub]
  exact sub_le_sub_left h _

theorem t1_abstention_lower (ok : p.Faithful) :
    regret n M O C ≤ mean p.abstention ∧ ∃ w, regret n M O C ≤ p.abstention w := by
  have h : mean (p.avg Protocol.count) ≤ capacity n M O C := by
    rw [capacity_eq, Nat.cast_min, Nat.cast_min]
    refine le_min (p.bound _ ?_) (le_min ?_ ?_)
    · intro i
      apply mean_bound
      intro w
      unfold Protocol.count
      exact_mod_cast (card_le_univ _).trans_eq (Fintype.card_fin _)
    · simpa using t1_information_conservation_bound p ok
    · simpa using t1_compute_transcript_rank_bound p ok
  obtain ⟨w, hw⟩ := mean_witness h
  refine ⟨?_, w, div_le_div_of_nonneg_right (sub_le_sub_left hw _) (by positivity)⟩
  have eq : mean p.abstention = (n - mean (p.avg Protocol.count)) / n := by
    rw [← mean_sub]
    unfold mean Mixture.abstention
    rw [← sum_div, div_right_comm]
  rw [eq]
  exact div_le_div_of_nonneg_right (sub_le_sub_left h _) (by positivity)

end

/-! ## Matching construction

Slots [0,d) read the left member of each two-cycle. Slots [d,d+q)
read the following q materialized bits. The summary begins at 2d+q.
Every other slot contains padding and does no work. -/

def pairs (n M O C : ℕ) := capacity n M O C - (M + O)
def direct (n M O C : ℕ) := min (O - pairs n M O C) (capacity n M O C - 2 * pairs n M O C)
def base (n M O C : ℕ) := 2 * pairs n M O C + direct n M O C

theorem t1_allocation :
    let K := capacity n M O C
    let d := pairs n M O C
    let q := direct n M O C
    d ≤ min O C ∧ 2 * d ≤ n ∧ 2 * d ≤ K ∧ K - 2 * d ≤ (O - d) + M ∧
      d + q ≤ O ∧ 2 * d + q ≤ K ∧ K - (2 * d + q) ≤ M := by
  unfold direct pairs capacity
  dsimp
  omega

def covered (n M O C : ℕ) := univ.filter fun j : Fin n => j.val < capacity n M O C

theorem covered_card : (covered n M O C).card = capacity n M O C := by
  let K := capacity n M O C
  have hk : K ≤ n := min_le_left _ _
  change (covered n M O C).card = K
  rw [← Fintype.card_fin K, ← card_univ]
  apply card_bij (fun j hj => (⟨j.val, (mem_filter.mp hj).2⟩ : Fin K))
  · intros; exact mem_univ _
  · intro a _ b _ e
    exact Fin.ext (congrArg (fun z : Fin K => z.val) e)
  · intro i _
    exact ⟨⟨i.val, by omega⟩, mem_filter.mpr ⟨mem_univ _, i.isLt⟩, rfl⟩

def readAddress (n M O C : ℕ) (i : Fin O) : Option (Fin n) :=
  let d := pairs n M O C
  let a := if i.val < d then 2 * i.val else d + i.val
  if h : i.val < d + direct n M O C ∧ a < n then some ⟨a, h.2⟩ else none

def storeTail (M O C : ℕ) (w : Input n) (i : Fin M) : Bit :=
  if h : base n M O C + i.val < capacity n M O C then
    target w ⟨base n M O C + i.val, h.trans_le (min_le_left _ _)⟩
  else 0

def paidXor (n M O C : ℕ) (r : History O) (i : Fin C) : Bit :=
  if h : i.val < pairs n M O C ∧ i.val < O then
    (r ⟨i.val, h.2⟩).2.1 + (r ⟨i.val, h.2⟩).2.2
  else 0

def slot {m : ℕ} (x : Bits m) (i : ℕ) : Bit := if h : i < m then x ⟨i,h⟩ else 0

def decode (t : Control M O C) (j : Fin n) : Bit :=
  let d := pairs n M O C
  if j.val < 2 * d then
    if j.val % 2 = 0 then slot t.2.1 (j.val / 2) else slot t.2.2 (j.val / 2)
  else if j.val < base n M O C then slot t.2.1 (j.val - d)
  else slot t.1 (j.val - base n M O C)

def pairedControl (M O C : ℕ) (w : Input n) : Control M O C :=
  let r := fun i => fetch w (readAddress n M O C i)
  (storeTail M O C w, fun i => (r i).1, paidXor n M O C r)

private theorem pairedFetch (w : Input n) (i : Fin O) (hi : i.val < pairs n M O C) :
    fetch w (readAddress n M O C i) =
      (target w ⟨2 * i.val, by have := @t1_allocation n M O C; omega⟩,
       w (⟨2 * i.val + 1, by have := @t1_allocation n M O C; omega⟩, false),
       w (⟨2 * i.val + 1, by have := @t1_allocation n M O C; omega⟩, true)) := by
  have h := @t1_allocation n M O C
  have hr := t1_pairing_cycles (n := n) |>.1 ⟨i.val, by omega⟩
  have ha : i.val < pairs n M O C + direct n M O C ∧ 2 * i.val < n := by omega
  simp only [readAddress, ite_eq_left hi, dite_eq_left ha, fetch, Option.elim_some, archive]
  rw [hr]

theorem decode_exact (w : Input n) (j : Fin n) (hj : j ∈ covered n M O C) :
    decode (pairedControl M O C w) j = target w j := by
  have h := @t1_allocation n M O C
  have hj' := (mem_filter.mp hj).2
  simp only [decode, pairedControl]
  split_ifs with hp he hd
  · have ho : j.val / 2 < O := by omega
    have hi : j.val / 2 < pairs n M O C := by omega
    simp only [slot, dite_eq_left ho, pairedFetch (M := M) (C := C) w (⟨j.val / 2, ho⟩ : Fin O) hi]
    exact congrArg (target w) (Fin.ext (by simp; omega))
  · have hc : j.val / 2 < C := by omega
    have hi : j.val / 2 < pairs n M O C := by omega
    have hh : j.val / 2 < pairs n M O C ∧ j.val / 2 < O := by omega
    simp only [slot, dite_eq_left hc, paidXor, dite_eq_left hh,
      pairedFetch (M := M) (C := C) w (⟨j.val / 2, hh.2⟩ : Fin O) hi]
    have eq : (⟨2 * (j.val / 2) + 1, by omega⟩ : Fin n) = j := Fin.ext (by simp; omega)
    rw [eq]
    rfl
  · let d := pairs n M O C
    unfold base at hd
    have ho : j.val - d < O := by omega
    have hn : ¬ j.val - d < d := by omega
    have ha : j.val - d < d + direct n M O C ∧ d + (j.val - d) < n := by omega
    rw [slot, dite_eq_left ho]
    simp only [readAddress, ite_eq_right (show ¬ j.val - pairs n M O C < pairs n M O C from hn),
      dite_eq_left (show j.val - pairs n M O C < pairs n M O C + direct n M O C ∧
        pairs n M O C + (j.val - pairs n M O C) < n from ha), fetch, Option.elim_some, archive]
    apply congrArg (target w)
    apply Fin.ext
    change pairs n M O C + (j.val - pairs n M O C) = j.val
    omega
  · unfold base at hd
    have hm : j.val - base n M O C < M := by unfold base; omega
    have ha : base n M O C + (j.val - base n M O C) < capacity n M O C := by unfold base; omega
    rw [slot, dite_eq_left hm, storeTail, dite_eq_left ha]
    apply congrArg (target w)
    apply Fin.ext
    change base n M O C + (j.val - base n M O C) = j.val
    unfold base
    omega

abbrev Coins (n M O C : ℕ) := {j : Fin n // j ∉ covered n M O C} → Bit

def completion (n M O C : ℕ) (g : Coins n M O C) : Protocol n M O C where
  summary := storeTail M O C
  address _ _ := readAddress n M O C
  causal _ _ _ _ _ := rfl
  history w i := fetch w (readAddress n M O C i)
  reads _ _ := rfl
  gates _ := paidXor n M O C
  issue _ := covered n M O C
  output t j := ⟨if h : j ∈ covered n M O C then decode t j else g ⟨j, h⟩, none⟩
  readable _ _ _ h := by contradiction

def pairedXorProtocol (n M O C : ℕ) := completion n M O C 0

theorem t1_paired_xor_schedule (w : Input n) :
    let d := pairs n M O C
    let q := direct n M O C
    (∀ i : Fin O, (readAddress n M O C i).isSome ↔ i.val < d + q) ∧
    (∀ i : Fin C, d ≤ i.val → paidXor n M O C ((pairedXorProtocol n M O C).history w) i = 0) ∧
    (∀ i : Fin M, capacity n M O C - (2*d+q) ≤ i.val → storeTail M O C w i = 0) := by
  have h := @t1_allocation n M O C
  refine ⟨?_, ?_, ?_⟩
  · intro i
    by_cases ok : i.val < pairs n M O C + direct n M O C
    · have hk : capacity n M O C ≤ n := min_le_left _ _
      have slotLt : (if i.val < pairs n M O C then 2*i.val else pairs n M O C + i.val) < n := by
        split <;> omega
      simp [readAddress, ok, slotLt]
    · simp [readAddress, ok]
  · intro i hi
    unfold paidXor
    split <;> first | rfl | omega
  · intro i hi
    unfold storeTail base
    split <;> first | rfl | omega

theorem completion_exact (g : Coins n M O C) :
    (completion n M O C g).Faithful ∧
      ∀ w, ((completion n M O C g).issued w).card = capacity n M O C := by
  refine ⟨?_, fun _ => covered_card⟩
  intro w j hj
  change j ∈ covered n M O C at hj
  change target w j = (if h : j ∈ covered n M O C then decode (pairedControl M O C w) j
    else g ⟨j, h⟩) + 0
  rw [dite_eq_left hj, add_zero, decode_exact w j hj]

theorem t1_paired_xor_protocol_exact :
    (pairedXorProtocol n M O C).Faithful ∧
    ∀ w, ((pairedXorProtocol n M O C).issued w).card = capacity n M O C :=
  completion_exact 0

theorem completion_iff (g : Coins n M O C) (w : Input n) :
    (completion n M O C g).correct w ↔ g = fun j => target w j.val := by
  constructor
  · intro h
    funext j
    have e := h j.val (mem_univ _)
    change target w j.val = (if h : j.val ∈ covered n M O C then
      decode (pairedControl M O C w) j.val else g ⟨j.val, h⟩) + 0 at e
    rwa [dite_eq_right j.property, add_zero, eq_comm] at e
  · rintro rfl j _
    change target w j = (if h : j ∈ covered n M O C then
      decode (pairedControl M O C w) j else target w j) + 0
    rw [add_zero]
    split
    · exact (decode_exact w j ‹_›).symm
    · rfl

noncomputable section

def uniformCompletion (n M O C : ℕ) : Mixture (Coins n M O C) n M O C where
  run := completion n M O C
  weight _ := (Fintype.card (Coins n M O C) : ℝ)⁻¹
  nonneg _ := by positivity
  mass := by
    rw [sum_const, card_univ, nsmul_eq_mul, mul_inv_cancel₀ (by positivity)]

theorem t1_uniform_completion_exact (w : Input n) :
    (uniformCompletion n M O C).abstention w = regret n M O C ∧
    (uniformCompletion n M O C).error w = vectorRisk n M O C := by
  let p := uniformCompletion n M O C
  have avg : p.avg Protocol.count w = capacity n M O C := by
    unfold Mixture.avg
    have h (i) : (p.run i).count w = capacity n M O C :=
      congrArg Nat.cast ((completion_exact i).2 w)
    simp_rw [h]
    rw [← sum_mul, p.mass, one_mul]
  have card : Fintype.card (Coins n M O C) = 2 ^ (n - capacity n M O C) := by
    rw [Fintype.card_fun, Fintype.card_subtype_compl (· ∈ covered n M O C),
      Fintype.card_coe, Fintype.card_fin, covered_card, ZMod.card]
  constructor
  · change (n - p.avg Protocol.count w) / n = _
    rw [avg]
    rfl
  · simp [Mixture.error, Mixture.avg, uniformCompletion, indicator, completion_iff, card, vectorRisk]

theorem t1_regret_formula :
    regret n M O C =
      max 0 (max ((n : ℝ) - M - 2 * O) (n - (M : ℝ) - O - C)) / n := by
  unfold regret
  rw [capacity_eq, Nat.cast_min, Nat.cast_min, Nat.cast_add, Nat.cast_mul, Nat.cast_ofNat,
    Nat.cast_add, Nat.cast_add]
  congr 1
  simp only [min_def, max_def]
  split_ifs <;> linarith

/-- The sets consist of all uniform-in-input risk guarantees, across all
finite seed spaces. The two least elements are attained by the same machine. -/
theorem t1_minimax_pareto_equality (n M O C : ℕ) :
    IsLeast {b : ℝ | ∃ (ι : Type) (_ : Fintype ι) (p : Mixture ι n M O C),
      p.Faithful ∧ ∀ w, p.abstention w ≤ b} (regret n M O C) ∧
    IsLeast {b : ℝ | ∃ (ι : Type) (_ : Fintype ι) (p : Mixture ι n M O C),
      ∀ w, p.error w ≤ b} (vectorRisk n M O C) := by
  constructor
  · refine ⟨⟨Coins n M O C, inferInstance, uniformCompletion n M O C,
      fun g => (completion_exact g).1, fun w => (t1_uniform_completion_exact w).1.le⟩, ?_⟩
    rintro b ⟨ι, fi, p, ok, h⟩
    obtain ⟨w, hw⟩ := (t1_abstention_lower p ok).2
    exact hw.trans (h w)
  · refine ⟨⟨Coins n M O C, inferInstance, uniformCompletion n M O C,
      fun w => (t1_uniform_completion_exact w).2.le⟩, ?_⟩
    rintro b ⟨ι, fi, p, h⟩
    obtain ⟨w, hw⟩ := (t1_full_vector_error_lower p).2
    exact hw.trans (h w)

theorem t1_phase_threshold_iff (ε : ℝ) (hε : 0 ≤ ε) :
    regret n M O C ≤ ε ↔
      ⌈(1 - ε) * n⌉₊ ≤ M + 2 * O ∧ ⌈(1 - ε) * n⌉₊ ≤ M + O + C := by
  rw [Nat.ceil_le, Nat.ceil_le, t1_regret_formula]
  by_cases hn : n = 0
  · simp [hn, hε]; constructor <;> positivity
  rw [div_le_iff₀ (by positivity), max_le_iff, max_le_iff,
    and_iff_right (mul_nonneg hε (Nat.cast_nonneg _))]
  push_cast
  constructor
  · rintro ⟨h, g⟩; constructor <;> linarith
  · rintro ⟨h, g⟩; constructor <;> linarith

theorem t1_negative_tolerance_rejected :
    ¬ regret 1 2 0 0 ≤ -1 ∧
    ⌈(1 - (-1 : ℝ)) * 1⌉₊ ≤ (2 : ℕ) ∧ ⌈(1 - (-1 : ℝ)) * 1⌉₊ ≤ (2 : ℕ) := by
  norm_num [regret, capacity, Nat.ceil_le]

theorem c103_compute_limited_1_1_1_substitution :
    regret 100 20 40 20 = 1/5 ∧ regret 100 40 40 20 = 0 ∧
    regret 100 20 60 20 = 0 ∧ regret 100 20 40 40 = 0 := by
  norm_num [regret, capacity]

theorem c103_info_limited_compute_saturation :
    regret 100 20 30 100 = 1/5 ∧ ∀ c ≥ 30, regret 100 20 30 c = 1/5 := by
  constructor
  · norm_num [regret, capacity]
  intro c hc
  norm_num [regret, capacity, min_eq_left hc]

end

open AlayaFormal.Stage4Reconstruction.WholeResourceComposition

def c103Loss (r : ℕ × ℕ × ℕ) : ℚ :=
  (100 - (capacity 100 r.1 r.2.1 r.2.2 : ℚ)) / 100

theorem c103_loss_eq (m o c : ℕ) : (c103Loss (m,o,c) : ℝ) = regret 100 m o c := by
  norm_num [c103Loss, regret]

theorem c103_two_residual_positive_separation :
    let work : Finset (ℕ × ℕ × ℕ) := {(20,30,20)}
    let exec := insert (40,30,20) work
    let full := insert (40,40,20) exec
    let dr := reprGap c103Loss work exec (by decide) (by decide)
    let db := budgetGap c103Loss exec full (by decide) (by decide)
    db = 1/10 ∧ 0 < db ∧ dr = 2/10 ∧ 0 < dr ∧
      c103Loss (20,30,20) - value c103Loss full (by decide) = dr + db ∧ dr + db = 3/10 := by
  let w : Finset (ℕ × ℕ × ℕ) := {(20,30,20)}
  let e := insert (40,30,20) w
  let f := insert (40,40,20) e
  have hw : w.Nonempty := by decide
  have he : e.Nonempty := by decide
  have hf : f.Nonempty := by decide
  have exactW : c103Loss (20,30,20) = value c103Loss w hw := by decide +kernel +revert
  have h := c2c_two_residual_exact_decomposition c103Loss w e f hw he hf
    (subset_insert _ _) (subset_insert _ _) (20,30,20) 0 (by rw [exactW, add_zero])
  refine ⟨by decide +kernel, by decide +kernel, by decide +kernel, by decide +kernel,
    ?_, by decide +kernel⟩
  have total := h.2.2.1
  rw [exactW, sub_self, zero_add] at total
  rw [← exactW] at total
  exact total

/-! ## S.19(1). Host fields, typed role bindings and temporal stages

Sections S.19(1)–(4) specify abstract contracts. The last section instantiates
them on a finite trace. Host evidence, identities, update grounds and audit
receipts are inputs to the model, with no claim of runtime implementation. -/

structure Span where
  lo : ℕ
  hi : ℕ
  deriving DecidableEq

def aligned (host : ByteArray) (s : Span) (field : ByteArray) : Bool :=
  decide (s.lo < s.hi ∧ s.hi ≤ host.size ∧ host.data.extract s.lo s.hi = field.data)

def hostSample := "猫 speaks".toUTF8

theorem s19_1_host_span_alignment_vs_prefix_offset :
    (∀ host s field, aligned host s field = true ↔
      s.lo < s.hi ∧ s.hi ≤ host.size ∧ host.data.extract s.lo s.hi = field.data) ∧
    "User: ".toUTF8.size = 6 ∧ aligned hostSample ⟨0,3⟩ "猫".toUTF8 = true ∧
    aligned hostSample ⟨6,9⟩ "猫".toUTF8 = false ∧
    hostSample.data.extract 6 9 ≠ "猫".toUTF8.data ∧
    aligned hostSample ⟨0,99⟩ hostSample = false ∧ aligned hostSample ⟨0,0⟩ .empty = false := by
  exact ⟨fun _ _ _ => decide_eq_true_iff, by decide +kernel⟩

inductive Binding where
  | mention (token : ℕ)
  | bound (identity : ℕ)
  deriving DecidableEq

structure Argument where
  role : ℕ
  ordinal : ℕ
  sortId : ℕ
  binding : Binding
  span : Span
  field : ByteArray

def capture (host : ByteArray) (args : List Argument) :=
  (host, args.filter fun a => aligned host a.span a.field)

structure GuardedFD where
  determinant : ℕ
  dependent : ℕ
  guard : Argument → Argument → Bool
  updateGround : Argument → Argument → Bool

structure PredicateSignature where
  version : ℕ
  roles : Finset ℕ
  types : ℕ → Finset ℕ
  fd : GuardedFD
  declared : fd.determinant ∈ roles ∧ fd.dependent ∈ roles ∧ fd.determinant ≠ fd.dependent

def PredicateSignature.accepts (p : PredicateSignature) (host : ByteArray) (a : Argument) :=
  aligned host a.span a.field && decide (a.role ∈ p.roles ∧ a.sortId ∈ p.types a.role)

structure Observation where
  evidence : List ℕ
  signature : ℕ
  key : Binding
  value : ℕ
  lo : ℕ
  hi : ℕ
  update : Bool
  deriving DecidableEq

/-- The signature version identifies the predicate and its FD. Mentions
cannot instantiate a determinant. Time order is checked at supersession. -/
def PredicateSignature.observe (p : PredicateSignature) (host : ByteArray)
    (key val : Argument) (id lo hi : ℕ) : Option Observation :=
  match key.binding, val.binding with
  | .bound k, .bound v =>
    if p.accepts host key && p.accepts host val && p.fd.guard key val &&
        decide (key.role = p.fd.determinant ∧ val.role = p.fd.dependent ∧ lo ≤ hi) then
      some ⟨[id], p.version, .bound k, v, lo, hi, p.fd.updateGround key val⟩
    else none
  | _, _ => none

theorem s19_1_typed_observation {p : PredicateSignature} {host : ByteArray}
    {key val : Argument} {id lo hi : ℕ} {o : Observation}
    (formed : p.observe host key val id lo hi = some o) :
    p.accepts host key = true ∧ p.accepts host val = true ∧
    key.role = p.fd.determinant ∧ val.role = p.fd.dependent ∧
    p.fd.guard key val = true ∧ lo ≤ hi ∧ o.update = p.fd.updateGround key val := by
  unfold PredicateSignature.observe at formed
  split at formed
  · split at formed
    · next ok =>
        cases formed
        simp only [Bool.and_eq_true, decide_eq_true_eq] at ok
        exact ⟨ok.1.1.1, ok.1.1.2, ok.2.1, ok.2.2.1, ok.1.2, ok.2.2.2, rfl⟩
    · contradiction
  · contradiction

structure Stage where
  evidence : List ℕ
  signature : ℕ
  key : Binding
  value : ℕ
  lo : ℕ
  hi : ℕ
  updates : Finset ℕ
  deriving DecidableEq

def Observation.stage (a : Observation) : Stage :=
  ⟨a.evidence, a.signature, a.key, a.value, a.lo, a.hi,
    if a.update = true ∧ a.lo ≤ a.hi then {a.lo} else ∅⟩

def sameKey (a b : Stage) : Bool :=
  match a.key, b.key with
  | .bound i, .bound j => decide (a.signature = b.signature ∧ i = j)
  | _, _ => false

def supersedes (b a : Stage) : Bool :=
  decide (sameKey a b = true ∧ a.value ≠ b.value ∧ a.lo ≤ a.hi ∧
    ∃ t ∈ b.updates, b.lo ≤ t ∧ t ≤ b.hi ∧ a.hi < t)

def Stage.merge (a b : Stage) : Stage :=
  { a with evidence := a.evidence ++ b.evidence, lo := min a.lo b.lo,
           hi := max a.hi b.hi, updates := a.updates ∪ b.updates }

/-- Find the next stage on this certified key's timeline. Other keys
can interleave, but a different value on this key separates two runs. -/
def mergeNext (a : Stage) : List Stage → Stage × List Stage
  | [] => (a, [])
  | b :: bs =>
    if sameKey a b then
      if a.value = b.value then (a.merge b, bs) else (a, b :: bs)
    else
      let (next, rest) := mergeNext a bs
      (next, b :: rest)

def addStage (a : Stage) (xs : List Stage) : List Stage :=
  let (next, rest) := mergeNext a xs
  next :: rest

def insertByTime (a : Observation) : List Observation → List Observation
  | [] => [a]
  | b :: bs => if a.lo ≤ b.lo then a :: b :: bs else b :: insertByTime a bs

def stages (xs : List Observation) :=
  ((xs.foldr insertByTime []).map Observation.stage).foldr addStage []

def activeStages (xs : List Observation) :=
  let merged := stages xs
  merged.filter fun a => !(merged.any fun b => supersedes b a)

def active (xs : List Observation) := (activeStages xs).flatMap Stage.evidence

theorem s19_1_stage_supersession_iff (a b : Stage) :
    supersedes b a = true ↔ sameKey a b = true ∧ a.value ≠ b.value ∧ a.lo ≤ a.hi ∧
      ∃ t ∈ b.updates, b.lo ≤ t ∧ t ≤ b.hi ∧ a.hi < t :=
  decide_eq_true_iff

/-- Activity tests all merged stages on the timeline. A defeating witness
need not occur on the next observation, nor at the start of its own run. -/
theorem s19_1_stage_activity_iff (xs : List Observation) (a : Stage) :
    a ∈ activeStages xs ↔ a ∈ stages xs ∧
      ¬ ∃ b ∈ stages xs, sameKey a b = true ∧ a.value ≠ b.value ∧ a.lo ≤ a.hi ∧
        ∃ t ∈ b.updates, b.lo ≤ t ∧ t ≤ b.hi ∧ a.hi < t := by
  have neg (p : Bool) : (!p) = true ↔ ¬ p = true := by cases p <;> decide
  simp only [activeStages, List.mem_filter, neg, List.any_eq_true, s19_1_stage_supersession_iff]

theorem s19_1_merge_preserves_update_times (a b c : Stage)
    (key : sameKey b c = true) (value : b.value = c.value)
    (h : supersedes b a = true ∨ supersedes c a = true) :
    supersedes (b.merge c) a = true := by
  have eq : sameKey a b = sameKey a c := by
    unfold sameKey at *
    cases hb : b.key <;> cases hc : c.key <;> simp [hb, hc] at key
    simp [key.1, key.2]
  rw [s19_1_stage_supersession_iff]
  rw [s19_1_stage_supersession_iff, s19_1_stage_supersession_iff] at h
  rcases h with ⟨k,v,valid,t,ht,lo,hi,lt⟩ | ⟨k,v,valid,t,ht,lo,hi,lt⟩
  · exact ⟨k,v,valid,t,mem_union_left _ ht,(min_le_left _ _).trans lo,
      hi.trans (le_max_left _ _),lt⟩
  · exact ⟨eq.trans k, value.symm ▸ v,valid,t,mem_union_right _ ht,
      (min_le_right _ _).trans lo, hi.trans (le_max_right _ _),lt⟩

def naiveActive : List Stage → List ℕ
  | [] => []
  | [a] => a.evidence
  | a :: b :: rest => (if supersedes b a then [] else a.evidence) ++ naiveActive (b :: rest)

def fact (id v : ℕ) : Observation := ⟨[id], 1, .bound 7, v, id, id, true⟩
def observations := [fact 1 0, fact 2 0, fact 3 1]

theorem s19_1_stage_merged_supersession :
    (∀ a b, supersedes b a = true → a.hi < b.hi) ∧
    (stages observations).map Stage.evidence = [[1,2],[3]] ∧
    active observations = [3] ∧ naiveActive (observations.map Observation.stage) = [1,3] ∧
    active [fact 1 0, {fact 2 1 with update := false}] = [1,2] ∧
    active [fact 1 0, {fact 2 1 with key := .mention 7}] = [1,2] ∧
    active [fact 1 0, {fact 2 1 with lo := 1}] = [1,2] := by
  refine ⟨?_, by decide +kernel⟩
  intro a b h
  obtain ⟨_,_,_,_,_,_,hi,lt⟩ := (s19_1_stage_supersession_iff a b).mp h
  exact lt.trans_le hi

theorem s19_1_stage_merge_preserves_late_update_witness :
    let a := fact 1 0
    let b := {fact 2 1 with update := false}
    let c := fact 3 1
    let merged := b.stage.merge c.stage
    stages [a,b,c] = [a.stage, merged] ∧ merged.updates = {3} ∧
    supersedes b.stage a.stage = false ∧ supersedes merged a.stage = true ∧
    active [a,b,c] = [2,3] ∧ active [{a with hi := 2},b,c] = [2,3] ∧
    active [{a with hi := 2},fact 2 1,{c with update := false}] = [1,2,3] ∧
    active [c,b,{fact 4 0 with key := .bound 8, lo := 2, hi := 2},a] = [2,3,4] ∧
    (stages [a,b,fact 3 0]).length = 3 := by
  decide +kernel

theorem s19_1_supersession_dag (a : Stage) :
    ¬ Relation.TransGen (fun x y => supersedes y x = true) a a := by
  have strict {b : Stage} (p : Relation.TransGen (fun x y => supersedes y x = true) a b) :
      a.hi < b.hi := by
    induction p with
    | single h => exact s19_1_stage_merged_supersession.1 _ _ h
    | tail _ h ih => exact ih.trans (s19_1_stage_merged_supersession.1 _ _ h)
  exact fun p => lt_irrefl _ (strict p)

structure RationalInterval where
  low : ℚ
  high : ℚ
  ordered : low ≤ high

/-- A universal guarantee quantifies over all realizations, including
the lower endpoint. Requiring every tail term to be positive is too strong. -/
theorem s19_1_rational_partial_sum_lower_guard (seen tail : RationalInterval) :
    ((∀ x ∈ Set.Icc seen.low seen.high, ∀ y ∈ Set.Icc tail.low tail.high,
        seen.low ≤ x + y) ↔ 0 ≤ tail.low) ∧
    (∀ x y : ℚ, x ≤ x + y ↔ 0 ≤ y) ∧
    ¬ (3/2 : ℚ) ≤ 3/2 + (-1/3) ∧ (0 : ℚ) ≤ -1/3 + 1/2 := by
  refine ⟨⟨?_, ?_⟩, fun x y => by simp, by norm_num, by norm_num⟩
  · intro h
    exact (le_add_iff_nonneg_right _).mp
      (h seen.low ⟨le_rfl, seen.ordered⟩ tail.low ⟨le_rfl, tail.ordered⟩)
  · intro h x hx y hy
    exact hx.1.trans (le_add_of_nonneg_right (h.trans hy.1))

section Induction

open AlayaFormal.JointExecution

def hostBytes (host : ByteArray) : Bytes := host.data.toList.map UInt8.toFin

/-- A positive argument must be backed by a root-reachable source leaf
with precisely this host, interval and field. Issuance checks reopening. -/
def PositiveLeaf {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (ctx : IssuanceContext σ) (dag : ProofDAG σ rules) (host : ByteArray) (a : Argument) :=
  ∃ i, ReachableFromRoot dag i ∧ ∃ r, dag.node i = .source r ∧
    ctx.snapshot.bytes (d.records r).source (d.records r).version = hostBytes host ∧
    (d.records r).interval = ⟨a.span.lo, a.span.hi⟩ ∧ (d.records r).expected = hostBytes a.field

/-- An anchored_induction disclosure carries the checked positive ProofDAG,
two distinct role spans and the complete supplied counterexample inventory.
The extrapolation remains an explicit assumption of the consumer. -/
structure AnchoredInduction (known : Finset ℕ) where
  σ : KernelSignature
  rules : RuleSet σ
  semantics : DeclaredSemantics σ
  ctx : IssuanceContext σ
  dag : ProofDAG σ rules
  output : CertifiedOutput σ
  valid : RulesSemanticallyValid semantics rules
  verified : verifyIssuance semantics ctx dag output.claim output = true
  host : ByteArray
  signature : PredicateSignature
  key : Argument
  val : Argument
  id : ℕ
  observation : Observation
  formed : signature.observe host key val id observation.lo observation.hi = some observation
  multiSpan : key.span ≠ val.span
  positiveKey : PositiveLeaf semantics ctx dag host key
  positiveValue : PositiveLeaf semantics ctx dag host val
  counterexamples : List ℕ
  disclosed : counterexamples.toFinset = known
  guard : ℕ → Prop
  conclusion : ℕ → Prop

variable {known : Finset ℕ} (d : AnchoredInduction known)

def AnchoredInduction.θ (m : Fin d.semantics.count) :=
  Satisfies d.semantics m d.output.claim.statement

def AnchoredInduction.ruleAssumption : Prop :=
  ∀ m x, d.θ m ∧ d.guard x → d.conclusion x

theorem s19_1_anchored_induction_disclosure :
    d.key.span ≠ d.val.span ∧ d.counterexamples.toFinset = known ∧
    (∃ m, Admissible d.semantics d.dag d.output m ∧ d.θ m) ∧
    (d.ruleAssumption → ∀ m, Admissible d.semantics d.dag d.output m →
      ∀ x, d.guard x → d.conclusion x) := by
  have h := thmJ1_conditional_issuance_soundness d.semantics d.ctx d.dag
    d.output.claim d.output d.valid d.verified
  exact ⟨d.multiSpan, d.disclosed, h.2, fun rule m hm x hx => rule m x ⟨h.1 m hm,hx⟩⟩

end Induction

/-! ## S.19(2). Frozen navigation and inference isolation -/

inductive Channel where
  | predicate | argument | roleContext
  deriving DecidableEq

structure NavigationClass where
  channel : Channel
  center : ℕ
  deriving DecidableEq

/-- Distances are evaluated separately in the three channels. The reversed
test is supplied by the center's own neighborhood index. -/
def admit (score : Channel → ℕ → ℚ) (reverse : Channel → ℕ → Bool)
    (centers : Finset ℕ) (r margin : ℚ) (c : NavigationClass) : Bool :=
  decide (c.center ∈ centers ∧ 0 < margin ∧ score c.channel c.center ≤ r ∧
    reverse c.channel c.center = true ∧
    ∀ i ∈ centers, i ≠ c.center → score c.channel c.center + margin ≤ score c.channel i)

theorem s19_2_unique_nearest {score : Channel → ℕ → ℚ} {rev : Channel → ℕ → Bool}
    {centers : Finset ℕ} {r margin : ℚ} {c : NavigationClass}
    (h : admit score rev centers r margin c = true) :
    rev c.channel c.center = true ∧ ∀ i ∈ centers, i ≠ c.center →
      score c.channel c.center < score c.channel i := by
  simp only [admit, decide_eq_true_eq] at h
  exact ⟨h.2.2.2.1, fun i hi hn =>
    (lt_add_of_pos_right _ h.2.1).trans_le (h.2.2.2.2 i hi hn)⟩

theorem s19_2_frozen_center_diameter_le_two_r {X : Type} [PseudoMetricSpace X]
    {x y center : X} {r : ℝ} (hx : dist x center ≤ r) (hy : dist y center ≤ r) :
    dist x y ≤ 2 * r := by
  rw [two_mul]
  exact (dist_triangle_right x y center).trans (add_le_add hx hy)

theorem s19_2_transitive_chaining_drifts_unbounded (limit : ℕ) :
    ∃ m : ℕ, (∀ i < m, dist (i : ℝ) (↑(i+1 : ℕ) : ℝ) ≤ 1) ∧
      (limit : ℝ) + 2 < dist (0 : ℝ) (m : ℝ) := by
  refine ⟨limit + 3, ?_, ?_⟩
  · intro i _
    simp
  · rw [Real.dist_eq, zero_sub, abs_neg, abs_of_nonneg (by positivity)]
    push_cast
    linarith

inductive LogicalRelation where
  | sameEntity | differentEntity | supersedes
  deriving DecidableEq

/-- Only evidence-bearing rules have a logical conclusion. -/
inductive Premise where
  | certified (claimId : ℕ) (relation : LogicalRelation)
  | navigation (label : NavigationClass)

def infer (xs : List Premise) : Finset (ℕ × LogicalRelation) :=
  (xs.filterMap (fun
    | .certified id r => some (id, r)
    | .navigation _ => none)).toFinset

def directFalseMergeRate (xs : List Premise) (noise : List NavigationClass) : ℚ :=
  ((infer (xs ++ noise.map .navigation) \ infer xs).card : ℚ) / noise.length

theorem s19_2_zero_logic_false_merge_under_isolation (xs : List Premise)
    (noise : List NavigationClass) :
    infer (xs ++ noise.map .navigation) = infer xs ∧ directFalseMergeRate xs noise = 0 := by
  have eq : infer (xs ++ noise.map .navigation) = infer xs := by
    simp [infer, List.filterMap_map]
  exact ⟨eq, by simp [directFalseMergeRate, eq]⟩

inductive Calibration where
  | uncalibrated
  | upper (mass : ℚ)
  deriving DecidableEq

/-- b is first-hop probability and bc the joint probability, conditional on
the frozen null population. Cross multiplication avoids conditioning on a
null event. A missing holdout never authorizes the squared estimate. -/
def certifyHops {N : ℕ} (holdout : Bool) (ε : ℚ) (b bc : Fin N → ℚ) : Calibration :=
  if holdout = true ∧ 0 ≤ ε ∧ ε ≤ 1 ∧
      ∀ i, (0 ≤ b i ∧ 0 ≤ bc i) ∧ bc i ≤ ε * b i ∧ b i ≤ ε then .upper (ε ^ 2 * N)
  else .uncalibrated

theorem s19_2_calibrated_two_hop {N : ℕ} {b bc : Fin N → ℚ} {ε mass : ℚ}
    {tested : Bool} (ok : certifyHops tested ε b bc = .upper mass) :
    ∑ i, bc i ≤ mass ∧ mass = ε ^ 2 * N ∧ tested = true := by
  unfold certifyHops at ok
  split at ok
  · next h =>
      cases ok
      refine ⟨?_, rfl, h.1⟩
      calc
        _ ≤ ∑ _ : Fin N, ε * ε := sum_le_sum fun i _ =>
          (h.2.2.2 i).2.1.trans (mul_le_mul_of_nonneg_left (h.2.2.2 i).2.2 h.2.1)
        _ = _ := by simp [sq, mul_comm]
  · contradiction

theorem s19_2_uncalibrated_rejected :
    certifyHops (N := 2) true (1/2) (fun _ => 1/2) (fun _ => 1/4) = .upper (1/2) ∧
    certifyHops (N := 2) false (1/2) (fun _ => 1/2) (fun _ => 1/4) = .uncalibrated ∧
    certifyHops (N := 2) true (1/2) (fun _ => 1/2) (fun _ => 1/2) = .uncalibrated ∧
    (1/2 : ℚ) > (1/2)^2 ∧
    admit (fun _ _ => 0) (fun _ _ => true) {1,2} 1 1 ⟨.predicate,1⟩ = false := by
  decide +kernel

/-! ## S.19(3). One owner for capacity and utility

Each offered profile is a union of selected roots. Offer generation may
prune, but the dual certificate ranges over the full root powerset. -/

abbrev Profile := Finset ℕ

structure Hyperedge where
  premises : Profile
  reward : ℕ

structure Field where
  roots : Profile
  footprint : ℕ → Finset ℕ
  edges : List Hyperedge
  budget : ℕ

namespace Field

variable (f : Field)

def atoms (z : Profile) := z.biUnion f.footprint
def cost (z : Profile) := (f.atoms z).card
def utility (z : Profile) :=
  (f.edges.map fun edge => if edge.premises ⊆ z then edge.reward else 0).sum

def feasible (z : Profile) := z ⊆ f.roots ∧ f.cost z ≤ f.budget
instance (z : Profile) : Decidable (f.feasible z) := by unfold feasible; infer_instance

def select : List Profile → Profile
  | [] => ∅
  | z :: zs =>
    let inc := select zs
    if f.feasible z ∧ f.utility inc ≤ f.utility z then z else inc

theorem selects (offers : List Profile) :
    f.feasible (f.select offers) ∧
    ∀ z ∈ offers, f.feasible z → f.utility z ≤ f.utility (f.select offers) := by
  induction offers with
  | nil => simp [select, feasible, cost, atoms]
  | cons z zs ih =>
    rw [select]
    split
    · next h =>
      refine ⟨h.1, ?_⟩
      intro a ha ok
      rcases List.mem_cons.mp ha with rfl | ha
      · exact le_rfl
      · exact (ih.2 a ha ok).trans h.2
    · next h =>
      refine ⟨ih.1, ?_⟩
      intro a ha ok
      rcases List.mem_cons.mp ha with rfl | ha
      · exact le_of_not_ge (fun bad => h ⟨ok, bad⟩)
      · exact ih.2 a ha ok

def lagrangian (price : ℚ) (z : Profile) :=
  (f.utility z : ℚ) + price * ((f.budget : ℚ) - f.cost z)

def dual (price : ℚ) : ℚ :=
  f.roots.powerset.sup' ⟨∅, mem_powerset.mpr (empty_subset _)⟩ (f.lagrangian price)

theorem weakDual {price : ℚ} (hp : 0 ≤ price) (z : Profile) (hz : f.feasible z) :
    (f.utility z : ℚ) ≤ f.dual price := by
  apply le_trans _ (le_sup' (f.lagrangian price) (mem_powerset.mpr hz.1))
  exact le_add_of_nonneg_right (mul_nonneg hp (sub_nonneg.mpr (by exact_mod_cast hz.2)))

end Field

theorem s19_3_single_owner_profile_selection_and_dual_cert
    (f : Field) (offers : List Profile) (price : ℚ) (hp : 0 ≤ price) :
    let inc := f.select offers
    let gap := f.dual price - f.utility inc
    f.feasible inc ∧ (∀ z ∈ offers, f.feasible z → f.utility z ≤ f.utility inc) ∧
    0 ≤ gap ∧ ∀ z, f.feasible z → (f.utility z : ℚ) - f.utility inc ≤ gap := by
  have h := f.selects offers
  exact ⟨h.1, h.2, sub_nonneg.mpr (f.weakDual hp _ h.1),
    fun z hz => sub_le_sub (f.weakDual hp z hz) le_rfl⟩

def sampleField : Field :=
  ⟨{1,2}, fun i => {i-1,i}, [⟨{1},2⟩, ⟨{1,2},7⟩], 3⟩

section Overflow

open AlayaFormal.Stage5FrontierClosures.CapacitatedSubgraphSelection

/-- K2 certifies the very same physical costs and rewards on *all* root
profiles. Its relaxed maximum never gets to choose the published profile. -/
structure K2Projection (f : Field) where
  atomCount : ℕ
  bundleCount : ℕ
  slots : ℕ
  model : Selection (Fin atomCount) (Fin bundleCount) ℕ
  page : Profile → Finset (Fin atomCount)
  faithful : ∀ z ∈ f.roots.powerset,
    spend model.bytes (page z) = f.cost z ∧ spend model.slots (page z) ≤ slots ∧
    AlayaFormal.Stage5FrontierClosures.CapacitatedSubgraphSelection.value model (page z) =
      f.utility z

theorem s19_3_k2_overflow_certificate {f : Field} (p : K2Projection f) (offers : List Profile)
    (L t : ℕ) (ht : 0 < t) (μ : ℕ → ℕ) :
    let inc := f.select offers
    let gap := (upperNumerator p.model f.budget L t μ : ℝ) / t - f.utility inc
    f.feasible inc ∧ 0 ≤ gap ∧
      ∀ z, f.feasible z → (f.utility z : ℝ) - f.utility inc ≤ gap := by
  let inc := f.select offers
  have hi : f.feasible inc := (f.selects offers).1
  have h := k2_executable_overflow_gap p.model f.budget p.slots L ht μ (p.page inc)
  rw [(p.faithful inc (mem_powerset.mpr hi.1)).2.2] at h
  have bound (z : Profile) (hz : f.feasible z) :
      f.utility z ≤ optimum p.model f.budget p.slots := by
    obtain ⟨bytes, slots, reward⟩ := p.faithful z (mem_powerset.mpr hz.1)
    rw [← reward]
    exact le_optimum p.model (Z := p.page z) ⟨bytes.trans_le hz.2, slots⟩
  refine ⟨hi, le_trans (sub_nonneg.mpr ?_) h, fun z hz => le_trans (sub_le_sub ?_ le_rfl) h⟩
  · exact_mod_cast bound inc hi
  · exact_mod_cast bound z hz

def sampleProjection : K2Projection sampleField where
  atomCount := 3
  bundleCount := 2
  slots := 3
  model := {
    bytes := fun _ => 1
    slots := fun _ => 1
    atoms := fun g => if g = 0 then {0,1} else {0,1,2}
    obligations := {0,1}
    alternatives := fun o => if o = 0 then {0} else {1}
    reward := fun o => if o = 0 then 2 else 7 }
  page z := univ.filter fun i => i.val ∈ sampleField.atoms z
  faithful := by decide +kernel

end Overflow

theorem s19_3_cosine_underreports :
    let f := sampleField
    let z := f.select [{1},{2}]
    let y := f.select [{1},{2},{1,2}]
    z = {1} ∧ y = {1,2} ∧ f.cost y = 3 ∧ f.cost {1} + f.cost {2} = 4 ∧
    f.utility z = 2 ∧ f.utility y = 9 ∧ f.dual 1 - f.utility z = 7 ∧
    (1 : ℚ) < (f.utility y : ℚ) - f.utility z ∧
    ({f with budget := 2}).select [{1,2}] = ∅ := by
  decide +kernel

/-! ## S.19(4). A cursor over acknowledged UTF-8 byte atoms

Index t is zero based. The algebra below acts on the committed log R only.
The execution theorem constructs this log from arbitrary attempts, including
timeouts, corrupt packets and missing acknowledgements. -/

section Cursor

variable {Atom : Type} [DecidableEq Atom] (R : ℕ → Finset Atom)

def prior (h : ℕ) := (range h).biUnion R
def delta (req committed : Finset Atom) := req \ committed
def committedDiff (t : ℕ) := delta (R t) (prior R t)

theorem prior_step (t : ℕ) : prior R (t+1) = prior R t ∪ R t := by
  simp [prior, range_add_one, union_comm]

private theorem earlier {i j : ℕ} (lt : i < j) :
    Disjoint (committedDiff R i) (committedDiff R j) := by
  apply disjoint_left.mpr
  intro a hi hj
  exact (mem_sdiff.mp hj).2 (mem_biUnion.mpr ⟨i, mem_range.mpr lt, (mem_sdiff.mp hi).1⟩)

theorem s19_4_span_diff_cursor_zero_retransmission (h : ℕ) :
    (∀ i < h, ∀ j < h, i ≠ j → committedDiff R i ∩ committedDiff R j = ∅) ∧
    (range h).biUnion (committedDiff R) = prior R h ∧
    ∑ t ∈ range h, (committedDiff R t).card = (prior R h).card := by
  have sep : Pairwise (fun i j => Disjoint (committedDiff R i) (committedDiff R j)) := by
    intro i j ne
    rcases lt_or_gt_of_ne ne with lt | gt
    · exact earlier R lt
    · exact (earlier R gt).symm
  have unionEq : (range h).biUnion (committedDiff R) = prior R h := by
    induction h with
    | zero => simp [prior]
    | succ h ih =>
      change prior (committedDiff R) (h+1) = _
      rw [prior_step, show prior (committedDiff R) h = prior R h from ih, prior_step]
      ext a
      simp only [committedDiff, delta, mem_union, mem_sdiff]
      tauto
  refine ⟨fun _ _ _ _ ne => disjoint_iff_inter_eq_empty.mp (sep ne), unionEq, ?_⟩
  rw [← unionEq, card_biUnion (fun i _ j _ ne => sep ne)]

end Cursor

inductive Obligation where
  | incompleteSlot | antecedent | bridge | holder
  deriving DecidableEq

structure Quote where
  pending : Obligation
  spent : ℕ
  reserved : ℕ
  price : ℕ
  continuation : ℕ
  deriving DecidableEq

def Quote.withinBudget (q : Quote) (B : ℕ) (onTime : Bool) :=
  onTime && decide (q.spent + q.reserved + q.price + q.continuation ≤ B)

def commit {α : Type} (inc candidate : α) (q : Quote) (B : ℕ)
    (replayed acknowledged onTime : Bool) :=
  if replayed && acknowledged && q.withinBudget B onTime then candidate else inc

theorem s19_4_budget_guarded_atomic_incumbent {α : Type} (inc candidate : α)
    (q : Quote) (B : ℕ) (replayed acknowledged onTime : Bool) :
    (commit inc candidate q B replayed acknowledged onTime ≠ inc ↔
      candidate ≠ inc ∧ replayed = true ∧ acknowledged = true ∧ onTime = true ∧
      q.spent + q.reserved + q.price + q.continuation ≤ B) ∧
    commit inc candidate q B replayed acknowledged false = inc ∧
    commit 7 9 ⟨.bridge, 2,1,3,1⟩ 7 true true true = 9 ∧
    commit 7 9 ⟨.bridge, 2,1,3,1⟩ 6 true true true = 7 ∧
    commit 7 9 ⟨.bridge, 2,1,3,1⟩ 7 true true false = 7 := by
  refine ⟨?_, by simp [commit, Quote.withinBudget], by decide, by decide, by decide⟩
  simp only [commit, Quote.withinBudget, Bool.and_eq_true, decide_eq_true_eq]
  split <;> simp_all

section Execution

structure Cursor (Atom : Type) where
  committedSpans : Finset Atom
  committedCost : ℕ
  incumbent : Option ℕ
  deriving DecidableEq

structure Attempt (Atom : Type) where
  request : Finset Atom
  pending : Obligation
  reserved : ℕ
  continuation : ℕ
  candidate : ℕ
  onTime : Bool
  acknowledged : Bool
  receive : Finset Atom → Finset Atom

variable {Atom : Type} [DecidableEq Atom] (s : Cursor Atom) (a : Attempt Atom)

def transfer := delta a.request s.committedSpans

def hop : Quote :=
  ⟨a.pending, s.committedCost, a.reserved, (transfer s a).card, a.continuation⟩

/-- At byte-atom granularity replay checks the exact incoming difference
against the pinned request. Missing or substituted atoms fail closed. -/
def replayed := decide (a.receive (transfer s a) = transfer s a)

def publish (B : ℕ) : Cursor Atom :=
  commit s ⟨s.committedSpans ∪ a.request, s.committedCost + (hop s a).price,
    some a.candidate⟩ (hop s a) B (replayed s a) a.acknowledged a.onTime

def posted (B : ℕ) : Finset Atom :=
  commit ∅ a.request (hop s a) B (replayed s a) a.acknowledged a.onTime

theorem s19_4_atomic_cursor_step (B : ℕ) :
    let next := publish s a B
    (next ≠ s → replayed s a = true ∧ a.acknowledged = true ∧
      (hop s a).withinBudget B a.onTime = true ∧ next.incumbent = some a.candidate) ∧
    next.committedSpans = s.committedSpans ∪ posted s a B ∧
    next.committedCost = s.committedCost + (delta (posted s a B) s.committedSpans).card := by
  simp only [publish, posted, commit]
  split
  · next h =>
      simp only [Bool.and_eq_true] at h
      exact ⟨fun _ => ⟨h.1.1,h.1.2,h.2,rfl⟩,rfl,rfl⟩
  · simp [delta]

variable (B : ℕ) (run : ℕ → Attempt Atom)

def execute : ℕ → Cursor Atom
  | 0 => ⟨∅,0,none⟩
  | t+1 => publish (execute t) (run t) B

def committedLog (t : ℕ) := posted (execute B run t) (run t) B
def committedDelta (t : ℕ) := delta (committedLog B run t) (execute B run t).committedSpans

theorem s19_4_committed_transfer (t : ℕ) :
    let old := execute B run t
    let att := run t
    committedDelta B run t =
      if replayed old att && att.acknowledged && (hop old att).withinBudget B att.onTime
      then transfer old att else ∅ := by
  simp only [committedDelta, committedLog, posted, commit, transfer, delta]
  split <;> simp

theorem s19_4_execution_zero_retransmission (h : ℕ) :
    let P := (execute B run h).committedSpans
    let D := committedDelta B run
    (∀ i < h, ∀ j < h, i ≠ j → D i ∩ D j = ∅) ∧
    (range h).biUnion D = P ∧ ∑ t ∈ range h, (D t).card = P.card ∧
    (execute B run h).committedCost = P.card := by
  have spans (t : ℕ) : (execute B run t).committedSpans = prior (committedLog B run) t := by
    induction t with
    | zero => simp [execute, prior]
    | succ t ih =>
      rw [execute, (s19_4_atomic_cursor_step _ _ _).2.1, prior_step, ih]
      rfl
  have diffs : committedDelta B run = committedDiff (committedLog B run) := by
    funext t
    rw [committedDelta, committedDiff, spans]
  have cost : (execute B run h).committedCost =
      ∑ t ∈ range h, (committedDelta B run t).card := by
    induction h with
    | zero => simp [execute]
    | succ t ih =>
      rw [execute, (s19_4_atomic_cursor_step _ _ _).2.2, sum_range_succ, ih]
      rfl
  have th := s19_4_span_diff_cursor_zero_retransmission (committedLog B run) h
  dsimp only
  rw [cost, spans, diffs]
  exact ⟨th.1,th.2.1,th.2.2,th.2.2⟩

end Execution

/-- The event interpretation is independent of the identity labels. The
certificate must establish both co-reference and distinctness on the
counted assertions. Uncertified instances cannot use this exact count. -/
structure Census (Event : Type) where
  assertions : Finset ℕ
  sourceRecord : ℕ → ℕ
  event : ℕ → Event
  identity : ℕ → ℕ
  certified : ∀ i ∈ assertions, ∀ j ∈ assertions, identity i = identity j ↔ event i = event j

def Census.N_artifact {Event : Type} (c : Census Event) := c.assertions.card
def Census.N_record {Event : Type} (c : Census Event) := (c.assertions.image c.sourceRecord).card
def Census.N_instance {Event : Type} (c : Census Event) := (c.assertions.image c.identity).card

def sampleCensus : Census Bool where
  assertions := {0,1,2,3}
  sourceRecord i := i / 2 + i % 2
  event i := decide (2 ≤ i)
  identity i := i / 2
  certified := by decide +kernel

theorem s19_4_three_cardinalities_distinct_witness :
    let c := sampleCensus
    c.N_artifact = 4 ∧ c.N_record = 3 ∧ c.N_instance = 2 ∧
    c.N_artifact ≠ c.N_record ∧ c.N_record ≠ c.N_instance ∧ c.N_artifact ≠ c.N_instance := by
  decide +kernel

section ScopeLP

variable {I J : Type} [Fintype I] [Fintype J]

/-- Rows are independently certified capacities and columns are potential
unread instance classes. A feasible dual is already a certificate. Claiming
the minimum additionally requires attainment of the least objective. -/
def dualCosts (A : I → J → ℝ) (b : I → ℝ) : Set ℝ :=
  {v | ∃ y : I → ℝ, (∀ i, 0 ≤ y i) ∧ (∀ j, 1 ≤ ∑ i, A i j * y i) ∧
    v = ∑ i, b i * y i}

theorem s19_4_dual_lp_scope_bound (A : I → J → ℝ) (b : I → ℝ) (x : J → ℝ) (y : I → ℝ)
    (hx : ∀ j, 0 ≤ x j) (capacity : ∀ i, ∑ j, A i j * x j ≤ b i)
    (hy : ∀ i, 0 ≤ y i) (cover : ∀ j, 1 ≤ ∑ i, A i j * y i) :
    ∑ j, x j ≤ ∑ i, b i * y i := by
  calc
    _ ≤ ∑ j, (∑ i, A i j * y i) * x j := sum_le_sum fun j _ =>
      le_mul_of_one_le_left (hx j) (cover j)
    _ = ∑ i, (∑ j, A i j * x j) * y i := by
      simp_rw [sum_mul]
      rw [sum_comm]
      exact sum_congr rfl fun i _ => sum_congr rfl fun j _ => mul_right_comm _ _ _
    _ ≤ _ := sum_le_sum fun i _ => mul_le_mul_of_nonneg_right (capacity i) (hy i)

theorem s19_4_minimum_scope_bound (A : I → J → ℝ) (b : I → ℝ) (x : J → ℝ)
    (hx : ∀ j, 0 ≤ x j) (capacity : ∀ i, ∑ j, A i j * x j ≤ b i)
    {v : ℝ} (minimum : IsLeast (dualCosts A b) v) : ∑ j, x j ≤ v := by
  obtain ⟨y,hy,cover,rfl⟩ := minimum.1
  exact s19_4_dual_lp_scope_bound A b x y hx capacity hy cover

end ScopeLP

/-! Unknown and failed inventory blocks contribute TOP, independently of
navigation exhaustion. Exclusions are justified only by a no-false-negative
mask. Extracted blocks count as audited but not as certified. -/

inductive Audit where
  | positive | negative | extracted | excluded | unknown | failed
  deriving DecidableEq

def Audit.certified (a : Audit) := a = .positive ∨ a = .negative
def Audit.audited (a : Audit) := a.certified ∨ a = .extracted

instance (a : Audit) : Decidable a.certified := by unfold Audit.certified; infer_instance
instance (a : Audit) : Decidable a.audited := by unfold Audit.audited; infer_instance

inductive ScopeStatus where
  | openScope | conditional_on_extraction | scope_closed_exact
  deriving DecidableEq

structure ScopeCert where
  expected : Finset ℕ
  seen : Finset ℕ
  inventory : Finset ℕ
  audit : ℕ → Audit

namespace ScopeCert

variable (s : ScopeCert)

def nav := s.expected \ s.seen
def topBlocks := s.inventory.filter (fun i => s.audit i = .unknown ∨ s.audit i = .failed)
def corpus := s.inventory \ (s.inventory.filter (fun i => (s.audit i).audited) ∪
  s.inventory.filter (fun i => s.audit i = .excluded))
def witnesses := s.inventory.filter (fun i => s.audit i = .positive)
def allCertified := ∀ i ∈ s.inventory, (s.audit i).audited → (s.audit i).certified
instance : Decidable s.allCertified := by unfold allCertified; infer_instance

def classify : ScopeStatus :=
  if s.nav = ∅ ∧ s.corpus = ∅ ∧ s.topBlocks = ∅ then
    if s.allCertified then .scope_closed_exact else .conditional_on_extraction
  else .openScope

theorem residuals :
    s.classify = if s.nav = ∅ ∧ s.corpus = ∅ then
        if s.allCertified then .scope_closed_exact else .conditional_on_extraction
      else .openScope := by
  have flags (h : s.corpus = ∅) : s.topBlocks = ∅ := by
    apply eq_empty_iff_forall_notMem.mpr
    intro i hi
    obtain ⟨mem, status⟩ := mem_filter.mp hi
    have hm : i ∈ s.corpus := by
      simp only [corpus, mem_sdiff, mem_union, mem_filter]
      rcases status with u | u <;> simp [mem, u, Audit.audited, Audit.certified]
    simp [h] at hm
  by_cases h : s.corpus = ∅
  · simp [classify, h, flags h]
  · simp [classify, h]

def upper : WithTop ℕ :=
  match s.classify with
  | .openScope => ⊤
  | .conditional_on_extraction => s.inventory.card
  | .scope_closed_exact => s.witnesses.card

/-- The independent truth set is used to validate the mask and replay
receipts. No outcome is required of provisional or unread records. -/
def Sound (truth : Finset ℕ) : Prop :=
  (∀ i ∈ s.inventory, i ∈ truth → s.audit i ≠ .excluded) ∧
  (∀ i ∈ s.inventory, (s.audit i).certified → (i ∈ truth ↔ s.audit i = .positive))

def append (i : ℕ) : ScopeCert :=
  { s with
    inventory := insert i s.inventory
    audit := fun j => if j = i then .unknown else s.audit j }

theorem lower {truth : Finset ℕ} (ok : s.Sound truth) :
    s.witnesses ⊆ s.inventory ∩ truth := by
  intro i hi
  obtain ⟨h, pos⟩ := mem_filter.mp hi
  exact mem_inter.mpr ⟨h, (ok.2 i h (.inl pos)).mpr pos⟩

theorem unresolved {i : ℕ} (hi : i ∈ s.inventory)
    (h : s.audit i = .unknown ∨ s.audit i = .failed) :
    i ∈ s.corpus ∧ s.classify = .openScope ∧ s.upper = ⊤ := by
  have hm : i ∈ s.corpus := by
    simp only [corpus, mem_sdiff, mem_union, mem_filter]
    rcases h with h | h <;> simp [hi, h, Audit.audited, Audit.certified]
  have ne : s.corpus ≠ ∅ := (show s.corpus.Nonempty from ⟨i, hm⟩).ne_empty
  have status : s.classify = .openScope := by simp [classify, ne]
  exact ⟨hm, status, by simp [upper, status]⟩

theorem append_invalidates {i : ℕ} (fresh : i ∉ s.inventory) :
    (s.append i).classify = .openScope ∧ (s.append i).upper = ⊤ ∧
    (s.append i).witnesses = s.witnesses := by
  have h := (s.append i).unresolved (i := i) (by simp [append]) (by simp [append])
  refine ⟨h.2.1, h.2.2, ?_⟩
  ext j
  simp only [witnesses, mem_filter]
  by_cases eq : j = i
  · subst j; simp [append, fresh]
  · simp [append, eq]

end ScopeCert

open ScopeStatus

theorem s19_4_dual_residual_scope_cert (s : ScopeCert) (truth : Finset ℕ)
    (ok : s.Sound truth) :
    (s.classify = openScope ↔ s.nav ≠ ∅ ∨ s.corpus ≠ ∅) ∧
    (s.classify = conditional_on_extraction ↔ s.nav = ∅ ∧ s.corpus = ∅ ∧ ¬ s.allCertified) ∧
    (s.classify = scope_closed_exact ↔ s.nav = ∅ ∧ s.corpus = ∅ ∧ s.allCertified) ∧
    s.witnesses.card ≤ (s.inventory ∩ truth).card ∧
    (↑(s.inventory ∩ truth).card : WithTop ℕ) ≤ s.upper ∧
    (s.classify = scope_closed_exact → s.witnesses = s.inventory ∩ truth) ∧
    (∀ i ∉ s.inventory, (s.append i).classify ≠ scope_closed_exact ∧
      (s.append i).witnesses = s.witnesses) := by
  have closed : s.classify = scope_closed_exact ↔
      s.nav = ∅ ∧ s.corpus = ∅ ∧ s.allCertified := by
    rw [s.residuals]
    split_ifs <;> simp_all
  have exactSet (h : s.classify = scope_closed_exact) : s.witnesses = s.inventory ∩ truth := by
    refine Subset.antisymm (s.lower ok) ?_
    intro i hi
    obtain ⟨mem, relevant⟩ := mem_inter.mp hi
    obtain ⟨_, empty, cert⟩ := closed.mp h
    have audited : (s.audit i).audited := by
      by_contra no
      have hm : i ∈ s.corpus := by
        simp [ScopeCert.corpus, mem, no, ok.1 i mem relevant]
      simp [empty] at hm
    exact mem_filter.mpr ⟨mem, (ok.2 i mem (cert i mem audited)).mp relevant⟩
  refine ⟨?_, ?_, closed, card_le_card (s.lower ok), ?_, exactSet, ?_⟩
  · rw [s.residuals]
    split_ifs <;> simp_all
    tauto
  · rw [s.residuals]
    split_ifs <;> simp_all
  · unfold ScopeCert.upper
    cases h : s.classify with
    | openScope => exact le_top
    | conditional_on_extraction =>
      exact WithTop.coe_le_coe.mpr (card_le_card inter_subset_left)
    | scope_closed_exact => rw [exactSet h]
  · intro i hi
    exact ⟨by rw [(s.append_invalidates hi).1]; decide, (s.append_invalidates hi).2.2⟩

/-! ## From a frozen inventory to a scope certificate

An excluded block needs a sound mask. Otherwise all of its required bytes
must be present before the audit can return a semantic result. -/

structure ScopePlan where
  expected : Finset ℕ
  inventory : Finset ℕ
  required : ℕ → Finset ℕ
  excluded : Finset ℕ
  failed : Finset ℕ
  extracted : Finset ℕ
  relevant : Finset ℕ → Bool

def ScopePlan.evaluate (plan : ScopePlan) (delivered : Finset ℕ) : ScopeCert :=
  ⟨plan.expected, delivered, plan.inventory, fun i =>
    if i ∈ plan.failed then .failed
    else if i ∈ plan.excluded then .excluded
    else if plan.required i ⊆ delivered then
      if i ∈ plan.extracted then .extracted
      else if plan.relevant (plan.required i ∩ delivered) then .positive else .negative
    else .unknown⟩

/-- Only capacity-certified residuals permit a finite instance bound.
In particular a failed block cannot disappear under a small dual cost. -/
noncomputable def ScopeCert.instanceUpper (s : ScopeCert) (seen residual : ℝ) : WithTop ℝ :=
  if s.topBlocks = ∅ then ↑(seen + residual) else ⊤

theorem s19_4_capacity_certified_instances {Event I J : Type} [Fintype I] [Fintype J]
    (s : ScopeCert) (c : Census Event) (seen : ℝ) (A : I → J → ℝ) (b : I → ℝ)
    (x : J → ℝ) (y : I → ℝ)
    (accounted : s.topBlocks = ∅ → (c.N_instance : ℝ) = seen + ∑ j, x j)
    (hx : ∀ j, 0 ≤ x j) (capacity : ∀ i, ∑ j, A i j * x j ≤ b i)
    (hy : ∀ i, 0 ≤ y i) (cover : ∀ j, 1 ≤ ∑ i, A i j * y i) :
    (↑(c.N_instance : ℝ) : WithTop ℝ) ≤ s.instanceUpper seen (∑ i, b i * y i) := by
  unfold ScopeCert.instanceUpper
  split
  · next h =>
      rw [accounted h]
      exact WithTop.coe_le_coe.mpr (add_le_add le_rfl
        (s19_4_dual_lp_scope_bound A b x y hx capacity hy cover))
  · exact le_top

/-! ## Abstract composition

The certified observation can issue a supersession premise only against
an actual earlier stage. Navigation noise is erased before offer generation.
The selected profile determines the attempts and only their committed bytes
reach the inventory audit. The mask and audit still require independent truth. -/

def AnchoredInduction.premises {known : Finset ℕ} (d : AnchoredInduction known)
    (history : List Observation) : List Premise :=
  if (stages history).any (supersedes d.observation.stage) then [.certified d.id .supersedes]
  else []

structure ProductionContract where
  known : Finset ℕ
  anchor : AnchoredInduction known
  history : List Observation
  noise : List NavigationClass
  nominate : Finset (ℕ × LogicalRelation) → List Profile
  field : Field
  certificate : K2Projection field
  attempts : Profile → ℕ → Attempt ℕ
  budget : ℕ
  inventory : ScopePlan

namespace ProductionContract

variable (p : ProductionContract)

def support := p.anchor.premises p.history
def offers := p.nominate (infer (p.support ++ p.noise.map .navigation))
def selected := p.field.select p.offers
def run := p.attempts p.selected
def cursor (h : ℕ) := execute p.budget p.run h
def scope (h : ℕ) := p.inventory.evaluate (p.cursor h).committedSpans

open AlayaFormal.JointExecution
open AlayaFormal.Stage5FrontierClosures.CapacitatedSubgraphSelection

structure Sound (h : ℕ) (truth : Finset ℕ) : Prop where
  typed : p.anchor.signature.accepts p.anchor.host p.anchor.key = true ∧
    p.anchor.signature.accepts p.anchor.host p.anchor.val = true
  disclosed : p.anchor.counterexamples.toFinset = p.known
  conditional : p.anchor.ruleAssumption → ∀ m,
    AlayaFormal.JointExecution.Admissible p.anchor.semantics p.anchor.dag p.anchor.output m →
    ∀ x, p.anchor.guard x → p.anchor.conclusion x
  isolated : infer (p.support ++ p.noise.map .navigation) = infer p.support
  feasible : p.field.feasible p.selected
  bestOffer : ∀ z ∈ p.offers, p.field.feasible z → p.field.utility z ≤ p.field.utility p.selected
  overflow : ∀ L t : ℕ, 0 < t → ∀ μ : ℕ → ℕ, ∀ z, p.field.feasible z →
    (p.field.utility z : ℝ) - p.field.utility p.selected ≤
      (upperNumerator p.certificate.model p.field.budget L t μ : ℝ) / t - p.field.utility p.selected
  disjoint : ∀ i < h, ∀ j < h, i ≠ j →
    committedDelta p.budget p.run i ∩ committedDelta p.budget p.run j = ∅
  delivered : (range h).biUnion (committedDelta p.budget p.run) = (p.cursor h).committedSpans
  once : ∑ i ∈ range h, (committedDelta p.budget p.run i).card = (p.cursor h).committedSpans.card
  spending : (p.cursor h).committedCost = (p.cursor h).committedSpans.card
  lower : (p.scope h).witnesses.card ≤ ((p.scope h).inventory ∩ truth).card
  upper : (↑((p.scope h).inventory ∩ truth).card : WithTop ℕ) ≤ (p.scope h).upper
  exactWhenClosed : (p.scope h).classify = scope_closed_exact →
    (p.scope h).witnesses = (p.scope h).inventory ∩ truth

end ProductionContract

theorem stage5_unified_production_contract_sound (p : ProductionContract) (h : ℕ)
    (truth : Finset ℕ) (audit : (p.scope h).Sound truth) : p.Sound h truth := by
  have typed := s19_1_typed_observation p.anchor.formed
  have anchor := s19_1_anchored_induction_disclosure p.anchor
  have selection := p.field.selects p.offers
  have deliveryLog := s19_4_execution_zero_retransmission p.budget p.run h
  have bounds := (s19_4_dual_residual_scope_cert (p.scope h) truth audit).2.2.2
  exact ⟨⟨typed.1, typed.2.1⟩, anchor.2.1, anchor.2.2.2, (s19_2_zero_logic_false_merge_under_isolation
    p.support p.noise).1, selection.1, selection.2, fun L t ht μ =>
      (s19_3_k2_overflow_certificate p.certificate p.offers L t ht μ).2.2,
    deliveryLog.1, deliveryLog.2.1, deliveryLog.2.2.1, deliveryLog.2.2.2,
    bounds.1, bounds.2.1, bounds.2.2.1⟩

/-! ## Concrete three-hop instantiation

The two source leaves reopen distinct spans of the same host. Three
overlapping requests spend the last available byte after reserving the
reply. The fourth inventory item is excluded by a checked negative mask. -/

def namedArgument (s : Span) : Argument := ⟨1,0,7,.bound 7,s,"猫".toUTF8⟩

def captured :=
  capture hostSample [namedArgument ⟨0,3⟩, namedArgument ⟨6,9⟩]

def sampleSignature (hasUpdate : Bool) : PredicateSignature where
  version := 1
  roles := {1,2}
  types := fun r => if r = 1 then {7} else {8}
  fd := ⟨1,2,fun k v => decide (k.ordinal = v.ordinal), fun _ _ => hasUpdate⟩
  declared := by decide +revert

def verbArgument : Argument := ⟨2,0,8,.bound 1,⟨4,10⟩,"speaks".toUTF8⟩

section HostProof

open AlayaFormal.JointExecution

def sampleBytes : SourceBytes exampleSignature := fun _ _ => hostBytes hostSample

def sampleSemantics : DeclaredSemantics exampleSignature where
  records r := if r = 0 then ⟨0,0,⟨0,3⟩,hostBytes "猫".toUTF8⟩
    else ⟨0,0,⟨4,10⟩,hostBytes "speaks".toUTF8⟩
  count := 2
  world m := { exampleSemantics.world m with bytes := sampleBytes }

set_option maxRecDepth 4096 in
def sampleInduction : AnchoredInduction {1,2} where
  σ := exampleSignature
  rules := exampleRules
  semantics := sampleSemantics
  ctx := ⟨⟨0,sampleBytes,fun _ _ => true⟩,exampleConditions⟩
  dag := positiveDAG
  output := exampleOutput
  valid := by decide +kernel
  verified := by decide +kernel
  host := captured.1
  signature := sampleSignature true
  key := captured.2.headD (namedArgument ⟨0,0⟩)
  val := verbArgument
  id := 3
  observation := fact 3 1
  formed := by decide +kernel
  multiSpan := by decide +kernel
  positiveKey := by exact ⟨⟨0,by decide⟩,by decide +kernel,0,by decide +kernel⟩
  positiveValue := by exact ⟨⟨1,by decide⟩,by decide +kernel,1,by decide +kernel⟩
  counterexamples := [1,2]
  disclosed := by decide
  guard i := i ∈ observations.flatMap Observation.evidence ∧ i ∉ [1,2]
  conclusion i := i ∈ active observations

end HostProof

theorem s19_1_guarded_role_binding_witness :
    let observe := fun k v => (sampleSignature true).observe hostSample k v 3 3 3
    let k := namedArgument ⟨0,3⟩
    observe k verbArgument = some (fact 3 1) ∧
    (sampleSignature false).observe hostSample k verbArgument 3 3 3 =
      some {fact 3 1 with update := false} ∧
    observe {k with sortId := 8} verbArgument = none ∧
    observe {k with binding := .mention 7} verbArgument = none ∧
    observe verbArgument k = none ∧
    observe k {verbArgument with ordinal := 1} = none ∧
    observe (namedArgument ⟨6,9⟩) verbArgument = none := by
  decide +kernel

def anchored := sampleInduction.premises [fact 1 0, fact 2 0]

def channels : List NavigationClass :=
  [⟨.predicate,1⟩, ⟨.argument,1⟩, ⟨.roleContext,1⟩]

def admitted (c : NavigationClass) : Bool :=
  admit (fun _ i => if i = 1 then 1 else 3) (fun _ _ => true) {1,2} 1 1 c

def R01 : Finset ℕ := range 3
def R34 : Finset ℕ := range 5
def R51 : Finset ℕ := range hostSample.size \ range 4

def requests (z : Profile) (t : ℕ) : Finset ℕ :=
  if {1,2} ⊆ z then
    match t with
    | 0 => R01
    | 1 => R34
    | 2 => R51
    | _ => ∅
  else ∅

def delivery (R : ℕ → Finset ℕ) (onTime : ℕ → Bool) (t : ℕ) : Attempt ℕ :=
  ⟨R t, match t with
    | 0 => .incompleteSlot
    | 1 => .antecedent
    | _ => .bridge, 0, 1, t, onTime t, true, id⟩

def published (R : ℕ → Finset ℕ) (onTime : ℕ → Bool) (h : ℕ) :=
  (execute (hostSample.size + 1) (delivery R onTime) h).committedSpans

theorem s19_4_timeout_retry_recovery_witness :
    let retry := delivery (fun _ => R01) (fun t => decide (0 < t))
    let state := execute 4 retry
    (retry 0).request = {0,1,2} ∧ (hop (state 0) (retry 0)).withinBudget 4 (retry 0).onTime = false ∧
    state 1 = state 0 ∧ state 1 = ⟨∅,0,none⟩ ∧
    (retry 1).request = {0,1,2} ∧ transfer (state 1) (retry 1) = {0,1,2} ∧
    replayed (state 1) (retry 1) = true ∧ (retry 1).acknowledged = true ∧
    (hop (state 1) (retry 1)).withinBudget 4 (retry 1).onTime = true ∧
    committedDelta 4 retry 0 = ∅ ∧ committedDelta 4 retry 1 = {0,1,2} ∧
    state 2 = ⟨{0,1,2},3,some 1⟩ ∧ transfer (state 2) (retry 2) = ∅ ∧
    publish (state 1) {retry 1 with acknowledged := false} 4 = state 1 ∧
    publish (state 1) {retry 1 with receive := fun _ => {0,2}} 4 = state 1 ∧
    publish (state 1) (retry 1) 3 = state 1 := by
  decide +kernel

def sampleInventory : ScopePlan where
  expected := range hostSample.size
  inventory := {1,34,51,52}
  required i := if i = 51 then R51 else if i = 34 then R34 else R01
  excluded := {52}
  failed := ∅
  extracted := ∅
  relevant bytes := decide (R51 ⊆ bytes)

def sampleContract : ProductionContract where
  known := {1,2}
  anchor := sampleInduction
  history := [fact 1 0, fact 2 0]
  noise := channels.filter admitted
  nominate facts := if (3,.supersedes) ∈ facts then [{1},{2},{1,2}] else []
  field := sampleField
  certificate := sampleProjection
  attempts z := delivery (requests z) (fun _ => true)
  budget := hostSample.size + 1
  inventory := sampleInventory

def chosen := sampleContract.selected
def finalScope := sampleInventory.evaluate

def finalCursor := published (requests chosen) (fun _ => true) 3
def lateCursor := published (requests chosen) (fun i => decide (i < 2)) 3

theorem s19_4_three_hop_witness :
    let R := requests chosen
    R 0 = R01 ∧ R 1 = R34 ∧ R 2 = R51 ∧
    let D := committedDelta (hostSample.size + 1) (delivery R (fun _ => true))
    D 0 = {0,1,2} ∧ D 1 = {3,4} ∧ D 2 = {5,6,7,8,9} ∧
    finalCursor = prior R 3 ∧ finalCursor = range 10 ∧
    lateCursor = prior R 2 ∧ (finalScope lateCursor).classify = openScope ∧
    (finalScope lateCursor).upper = ⊤ := by
  decide +kernel

theorem s19_4_scope_rejections :
    let s := finalScope finalCursor
    let pending : ScopeCert := {s with audit := fun _ => .extracted}
    let failed : ScopeCert := {s with audit := fun _ => .failed}
    pending.classify = conditional_on_extraction ∧ failed.nav = ∅ ∧
    failed.corpus = s.inventory ∧ failed.classify = openScope ∧
    (s.append 53).classify = openScope ∧
    ({s with seen := ∅}).classify = openScope ∧ ¬ s.Sound {51,52} := by
  refine ⟨by decide +kernel, by decide +kernel, by decide +kernel,
    by decide +kernel, by decide +kernel, by decide +kernel, ?_⟩
  intro ok
  exact ok.1 52 (by decide +kernel) (by decide) (by decide +kernel)

theorem s19_4_residual_scope_witness :
    let late := finalScope lateCursor
    let failed := {sampleInventory with failed := {34}}.evaluate finalCursor
    let provisional := {sampleInventory with extracted := {34}}.evaluate finalCursor
    late.nav = {5,6,7,8,9} ∧ late.corpus = {51} ∧ late.topBlocks = {51} ∧
    failed.nav = ∅ ∧ failed.corpus = {34} ∧ failed.topBlocks = {34} ∧
    failed.classify = openScope ∧ failed.upper = ⊤ ∧
    provisional.nav = ∅ ∧ provisional.corpus = ∅ ∧ provisional.topBlocks = ∅ ∧
    provisional.classify = conditional_on_extraction ∧
    (finalScope finalCursor).classify = scope_closed_exact := by
  decide +kernel

theorem stage5_unified_three_hop_witness :
    let s := finalScope finalCursor
    let D := committedDelta sampleContract.budget sampleContract.run
    sampleContract.Sound 3 {51} ∧
    captured.1 = hostSample ∧ captured.2.map Argument.span = [⟨0,3⟩] ∧
    active observations = [3] ∧ channels.filter admitted = channels ∧
    infer (anchored ++ channels.map .navigation) = {(3,.supersedes)} ∧
    directFalseMergeRate anchored channels = 0 ∧
    chosen = {1,2} ∧ sampleField.feasible chosen ∧
    sampleField.dual 1 - sampleField.utility chosen = 0 ∧
    (∀ i < 3, ∀ j < 3, i ≠ j → D i ∩ D j = ∅) ∧
    (range 3).biUnion D = finalCursor ∧
    ∑ i ∈ range 3, (D i).card = finalCursor.card ∧
    s.classify = scope_closed_exact ∧ s.witnesses = {51} ∧
    (s.append 53).classify = openScope ∧ (s.append 53).witnesses = {51} := by
  have iso := s19_2_zero_logic_false_merge_under_isolation anchored channels
  let s := finalScope finalCursor
  have ok : s.Sound {51} := by
    unfold ScopeCert.Sound
    decide +kernel
  have sound := stage5_unified_production_contract_sound sampleContract 3 {51} ok
  have closed : s.classify = scope_closed_exact := by decide +kernel
  have hit : s.witnesses = {51} := (sound.exactWhenClosed closed).trans (by decide +kernel)
  have app := s.append_invalidates (i := 53) (by decide +kernel)
  refine ⟨sound, rfl, by decide +kernel, s19_1_stage_merged_supersession.2.2.1,
    by decide +kernel, iso.1.trans (by decide +kernel), iso.2, by decide +kernel,
    sound.feasible, by decide +kernel, sound.disjoint, sound.delivered,
    sound.once, closed, hit, app.1, app.2.2.trans hit⟩

end AlayaFormal.Stage5FrontierClosures.ThreeResourceParetoTightness

end
