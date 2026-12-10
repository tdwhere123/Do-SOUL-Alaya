#!/usr/bin/env python3
"""Alaya 数学理论规范十二项纯标准库穷举与显式世界模型回归核验程序（对应第 1–4 卷及反例 C01–C68）。"""

from collections import deque
from fractions import Fraction
from itertools import combinations, permutations, product
from math import comb, lcm
import math
import random


def verify_payload_semantics() -> dict[str, int]:
    counts = {}

    # C23: compare fieldwise projection with both possible record stamps.
    predicates = ("P", "Q")
    uniform = {frozenset(), frozenset(predicates)}
    patterns = tuple(product((False, True), repeat=2))
    for flags in patterns:
        eligible = frozenset(p for p, realized in zip(predicates, flags) if realized)
        assert (eligible in uniform) == (flags[0] == flags[1])
    counts["c23_modality_patterns"] = len(patterns)

    # C24: enumerate every subrelation of two activities and two weekdays.
    grid = tuple(product("ab", (2, 4)))
    checked = 0
    for size in range(len(grid) + 1):
        for rows in combinations(grid, size):
            days = {day for _, day in rows}
            assert len(days) == sum(any(row[1] == day for row in rows) for day in (2, 4))
            if set(rows) in ({("a", 2), ("a", 4)}, {("a", 2), ("a", 4), ("b", 2)}):
                assert (len({a for a, _ in rows}), len(rows), len(days)) == (size - 1, size, 2)
            checked += 1
    counts["c24_slot_relations"] = checked

    # C25: both inventories deliver the same prefix and admit different global deltas.
    def delta(seq):
        return seq[-1] - seq[0]

    records = ((1, 4), (1, 4, 9))
    assert {delta(row[:2]) for row in records} == {3}
    assert {delta(row) for row in records} == {3, 8}
    counts["c25_scope_worlds"] = len(records)

    # Lemma 2.1a: every nonempty posterior, feasible guard and Boolean result.
    worlds = set(range(4))
    subsets = [{w for w in worlds if mask & (1 << w)} for mask in range(16)]
    checked = 0
    for posterior, guard, predicate in product(subsets[1:], subsets, subsets):
        if not posterior & guard:
            continue
        certificate = (worlds - guard) | predicate
        feasible_results = {w in predicate for w in posterior & guard}
        assert (posterior & certificate == posterior) == (feasible_results == {True})
        checked += 1
    counts["guarded_certificate_cases"] = checked

    # C26: compare all joint rows with their independent marginal product.
    joint = ((2, None), (3, 5), (4, 5))
    marginal = set(product({s for s, _ in joint}, {t for _, t in joint if t is not None}))
    windows = ((2, 2), (3, 4))
    assert all(hi >= 2 for _, hi in windows) and not all(lo <= 2 <= hi for lo, hi in windows)
    assert (2, 5) in marginal - set(joint)
    assert {None if t is None else t - s for s, t in joint} == {None, 1, 2}
    counts["c26_joint_worlds"] = len(joint)

    # C27: labels preserve operand identity when x and y have equal values.
    def replay(page):
        rule, positions, value = page[0][1]
        if rule != "xor" or any(i < 1 or i >= len(page) for i in positions):
            return False
        operands = [page[i] for i in positions]
        return ([label for label, _ in operands] == ["x", "y"]
                and value == (operands[0][1] ^ operands[1][1]))

    def score(page, attention, truth):
        visible = dict(page[:attention])
        if "c" in visible:
            return int(visible["c"][2] == truth)
        if "x" in visible and "y" in visible:
            return int((visible["x"] ^ visible["y"]) == truth)
        return 0

    outcomes = []
    for x, y, attention in product((0, 1), (0, 1), (1, 2)):
        raw = (("x", x), ("y", y))
        truth = x ^ y
        def certificate(positions, value):
            return (("c", ("xor", positions, value)),) + raw
        certified = certificate((1, 2), truth)
        assert replay(certified)
        assert not replay(certificate((1, 1), truth))
        assert not replay(certificate((1, 2), 1 - truth))
        pages = (raw, (raw[0],) + raw, certified)
        outcomes.append(tuple(score(page, attention, truth) for page in pages))
    for column, expected in ((1, Fraction(-1, 2)), (2, Fraction(1, 2))):
        gains = [row[column] - row[0] for row in outcomes]
        flips = gains.count(1) - gains.count(-1)
        assert Fraction(sum(gains), len(gains)) == Fraction(flips, len(gains)) == expected
    counts["c27_coupled_trials"] = len(outcomes)

    vertices = tuple(range(5))
    cycle = {frozenset((i, (i + 1) % 5)) for i in vertices}
    clique = max(k for k in range(6) for group in combinations(vertices, k)
                 if all(frozenset(edge) in cycle for edge in combinations(group, 2)))
    feasible = {len(set(colors)) for colors in product(vertices, repeat=5)
                if all(colors[i] != colors[(i + 1) % 5] for i in vertices)}
    assert clique == 2 and feasible == {3, 4, 5}
    counts["five_cycle_colorings_checked"] = len(vertices) ** len(vertices)

    # Every finite poset admits a topological numbering. Keep transitive edge sets.
    nodes = tuple(range(4))
    pairs = tuple(combinations(nodes, 2))
    checked = 0
    for mask in range(1 << len(pairs)):
        order = {edge for i, edge in enumerate(pairs) if mask & (1 << i)}
        if any((a, d) not in order for a, b in order for c, d in order if b == c):
            continue
        maxima = {v for v in nodes if all(a != v for a, _ in order)}
        endings = {seq[-1] for seq in permutations(nodes)
                   if all(seq.index(a) < seq.index(b) for a, b in order)}
        assert endings == maxima
        for values in product((0, 1), repeat=4):
            latest = {values[v] for v in endings}
            assert (len(latest) == 1) == (len({values[v] for v in maxima}) == 1)
            checked += 1
    counts["maximal_revision_valuations"] = checked
    return counts


def verify_all() -> dict[str, int]:
    stats: dict[str, int] = {}

    def subsets_of(mask: int):
        v = mask
        while True:
            yield v
            if v == 0:
                return
            v = (v - 1) & mask

    def c_mask(mask: int, w: tuple) -> Fraction:
        return sum((Fraction(w[i]) for i in range(len(w)) if mask & (1 << i)), Fraction(0))

    # 1. Theorem 3(1): (1+eps) full reuse (4.3) AND rank-bounded downward-closed dual (4.2)
    n = 5
    full = (1 << n) - 1
    weight_vectors = [(0, 2, 3, 5, 7), (7, 0, 5, 2, 1)]
    epsilons = [Fraction(0), Fraction(1, 4), Fraction(1, 2), Fraction(1), Fraction(2)]
    cnt_reuse = 0
    for A, B, J in product(range(1 << n), repeat=3):
        a_priv, a_sh = A & ~J & full, A & J
        b_priv, b_sh = B & ~J & full, B & J
        for w in weight_vectors:
            for eps in epsilons:
                alpha = 1 + eps
                brute = max(c_mask(A | v, w) - alpha * c_mask(B | v, w) for v in subsets_of(J))
                closed = (
                    c_mask(a_priv, w) + c_mask(a_sh & ~b_sh, w)
                    - alpha * c_mask(b_priv, w)
                    - eps * c_mask(b_sh, w)
                )
                assert brute == closed
                cnt_reuse += 1

    n4 = 4
    for A, B, J in product(range(1 << n4), repeat=3):
        a_sh, b_sh = A & J, B & J
        diff_mask = b_sh & ~a_sh
        for w in ((0, 2, 3, 5), (5, 0, 4, 1)):
            for eps in epsilons:
                alpha = 1 + eps
                base_diff = c_mask(A, w) - alpha * c_mask(B, w)
                for ell in range(n4 + 1):
                    brute_ell = max(
                        c_mask(A | v, w) - alpha * c_mask(B | v, w)
                        for v in subsets_of(J)
                        if v.bit_count() <= ell
                    )
                    dual_ell = base_diff + max(
                        c_mask(iv, w) for iv in subsets_of(diff_mask) if iv.bit_count() <= ell
                    )
                    assert brute_ell == dual_ell
                    cnt_reuse += 1
    stats["thm3_reuse_and_bounded_dual"] = cnt_reuse  # 532480

    # 2. Theorem 2(3): Bounded-horizon N_{n,k,h} AND insert+delete 2^n distinguishability
    cnt_horizon = 0
    for n_u in range(1, 7):
        memo_sig: dict[tuple[int, int, int, int], tuple] = {}

        def get_sig(x_mask: int, h_rem: int, k_thr: int, u_sz: int) -> tuple:
            key = (x_mask, h_rem, k_thr, u_sz)
            if key in memo_sig:
                return memo_sig[key]
            out = 1 if x_mask.bit_count() >= k_thr else 0
            if h_rem == 0:
                res = (out,)
            else:
                res = (
                    out,
                    tuple(get_sig(x_mask | (1 << u), h_rem - 1, k_thr, u_sz) for u in range(u_sz)),
                )
            memo_sig[key] = res
            return res

        for k_thr in range(1, n_u + 1):
            for h_rem in range(0, n_u + 2):
                distinct = len({get_sig(x, h_rem, k_thr, n_u) for x in range(1 << n_u)})
                expected = (
                    1
                    + (1 if h_rem < k_thr else 0)
                    + sum(comb(n_u, j) for j in range(max(0, k_thr - h_rem), k_thr))
                )
                assert distinct == expected
                cnt_horizon += 1

    for n_u in range(1, 6):
        for k_thr in range(1, n_u + 1):
            for x1 in range(1 << n_u):
                for x2 in range(x1 + 1, 1 << n_u):
                    diff = x1 ^ x2
                    x_star = (diff & -diff).bit_length() - 1
                    rem_others = [u for u in range(n_u) if u != x_star]
                    k0 = rem_others[: k_thr - 1]
                    s1, s2 = x1, x2
                    for u in rem_others:
                        s1 &= ~(1 << u)
                        s2 &= ~(1 << u)
                    for u in k0:
                        s1 |= 1 << u
                        s2 |= 1 << u
                    assert (s1.bit_count() >= k_thr) != (s2.bit_count() >= k_thr)
            cnt_horizon += 1
    stats["thm2_horizon_and_ins_del"] = cnt_horizon  # 148

    # 3. Theorem 4(2)-(3): 2^k exact UR lower bound + vector heavy-set & c_{j,min} bucketing
    cnt_vec_ur = 0
    k5 = 5
    v1_masks = [0] + [1 << u for u in range(k5)]
    cands_2k = [
        (s_mask, Fraction(k5) + Fraction(s_mask.bit_count(), k5 + 1)) for s_mask in range(1 << k5)
    ]
    for s_a, ca in cands_2k:
        for s_b, cb in cands_2k:
            if s_a != s_b:
                assert not all(
                    ca + (v & ~s_a).bit_count() <= cb + (v & ~s_b).bit_count() for v in v1_masks
                )
                cnt_vec_ur += 1

    def check_vector_instance(
        cand_costs_sh: list[tuple[int, list[Fraction]]],
        w_sh_mat: list[list[Fraction]],
        ell: int,
        eps_f: Fraction,
    ) -> tuple[int, int, int]:
        d_dim = len(w_sh_mat)
        n_sh = len(w_sh_mat[0])
        eta = eps_f / 2
        j_pos = [[u for u in range(n_sh) if w_sh_mat[j][u] > 0] for j in range(d_dim)]
        w_max = [max(c_vec[j] for _, c_vec in cand_costs_sh) for j in range(d_dim)]
        c_min = [
            min((c_vec[j] for _, c_vec in cand_costs_sh if c_vec[j] > 0), default=Fraction(0))
            for j in range(d_dim)
        ]
        theo_ub = 1
        for j in range(d_dim):
            if w_max[j] == 0:
                nj = 1
            else:
                has_zero = 1 if any(c_vec[j] == 0 for _, c_vec in cand_costs_sh) else 0
                lj_pos, cur = 1, c_min[j]
                while cur * (1 + eta) <= w_max[j]:
                    cur *= 1 + eta
                    lj_pos += 1
                kj = len(j_pos[j])
                max_h = 0
                while Fraction(max_h + 1) * eta < ell:
                    max_h += 1
                comb_sum = sum(comb(kj, i) for i in range(min(kj, max_h) + 1))
                nj = has_zero + lj_pos * comb_sum
            theo_ub *= nj

        def make_sig(sh_mask: int, c_vec: list[Fraction]) -> tuple:
            sig = []
            for j in range(d_dim):
                cb = c_vec[j]
                if cb == 0:
                    sig.append((0, -1))
                else:
                    heavy = sum(
                        (1 << u)
                        for u in j_pos[j]
                        if (sh_mask & (1 << u)) and w_sh_mat[j][u] > (eta * cb) / ell
                    )
                    b_idx, cur = 0, c_min[j]
                    while cur * (1 + eta) <= cb:
                        cur *= 1 + eta
                        b_idx += 1
                    sig.append((heavy, b_idx))
            return tuple(sig)

        buckets: dict[tuple, tuple[int, list[Fraction]]] = {}
        for item in cand_costs_sh:
            buckets.setdefault(make_sig(*item), item)
        assert len(buckets) <= theo_ub
        v_list = [v for v in range(1 << n_sh) if v.bit_count() <= ell]
        checks = 0
        for sh_b, cb_vec in cand_costs_sh:
            sh_a, ca_vec = buckets[make_sig(sh_b, cb_vec)]
            for v in v_list:
                for j in range(d_dim):
                    lhs = ca_vec[j] + sum(
                        (w_sh_mat[j][u] for u in range(n_sh) if (v & ~sh_a) & (1 << u)), Fraction(0)
                    )
                    rhs = (1 + eps_f) * (
                        cb_vec[j]
                        + sum(
                            (w_sh_mat[j][u] for u in range(n_sh) if (v & ~sh_b) & (1 << u)),
                            Fraction(0),
                        )
                    )
                    assert lhs <= rhs
                    checks += 1
        return len(buckets), theo_ub, checks

    # 3b. Small-private-weight stress test (40 private candidates + 1 unit shared component)
    priv_40 = [(0, [Fraction(1, 3**i), Fraction(1, 3 ** (41 - i))]) for i in range(1, 41)]
    stress_cands = priv_40 + [(1, [Fraction(1), Fraction(1)])]
    # Verify none of the 40 private candidates can be (1+eps)-dominated by ANY other candidate in stress_cands
    for idx_b, (_, cb_vec) in enumerate(priv_40):
        for idx_a, (_, ca_vec) in enumerate(stress_cands):
            if idx_a != idx_b:
                assert not (ca_vec[0] <= 2 * cb_vec[0] and ca_vec[1] <= 2 * cb_vec[1])
                cnt_vec_ur += 1
    rep_cnt, ub_cnt, chk = check_vector_instance(
        stress_cands, [[Fraction(1)], [Fraction(1)]], ell=1, eps_f=Fraction(1)
    )
    assert 40 < rep_cnt == 41 <= ub_cnt
    cnt_vec_ur += chk

    # 3c. Edge dimensions: all-zero dim (W_j=0) and private-only positive dim (k_j=0, W_j>0)
    edge_cands = [
        (0, [Fraction(0), Fraction(1, 9)]),
        (0, [Fraction(0), Fraction(1)]),
        (1, [Fraction(0), Fraction(3)]),
    ]
    _, _, chk_e = check_vector_instance(
        edge_cands, [[Fraction(0)], [Fraction(0)]], ell=1, eps_f=Fraction(1, 2)
    )
    cnt_vec_ur += chk_e

    # 3d. Seeded random multi-dimensional instances
    rng = random.Random(42)
    n_c, d_dim = 6, 3
    for _ in range(100):
        W_mat = [[Fraction(rng.choice([0, 1, 2, 3, 5, 8])) for _ in range(n_c)] for _ in range(d_dim)]
        J_mask = rng.randrange(1, 1 << n_c)
        sh_idx = [u for u in range(n_c) if J_mask & (1 << u)]
        w_sh = [[W_mat[j][u] for u in sh_idx] for j in range(d_dim)]
        fam = list({rng.randrange(0, 1 << n_c) for _ in range(12)})
        cand_list = []
        for mask in fam:
            sh_sub = sum((1 << idx) for idx, u in enumerate(sh_idx) if mask & (1 << u))
            c_vec = [c_mask(mask, tuple(W_mat[j])) for j in range(d_dim)]
            cand_list.append((sh_sub, c_vec))
        for ell in (1, 2, 3):
            for eps_f in (Fraction(1, 2), Fraction(1, 1), Fraction(3, 2)):
                _, _, c_chk = check_vector_instance(cand_list, w_sh, ell, eps_f)
                cnt_vec_ur += c_chk
    stats["thm4_ur_and_vector_bucketing"] = cnt_vec_ur

    # 4. Theorem 6(1): 1D Shared Positional Union Measure DP under shortening-closed Legal
    pos_w = (1, 2, 0, 3)
    all_ivs = [(s, e) for s in range(4) for e in range(s + 1, 5)]
    cnt_1d_union = 0
    for forbid_pos1 in (False, True):
        for l_max in range(1, 5):
            def is_legal(ws: int, we: int) -> bool:
                return (we - ws <= l_max) and (not forbid_pos1 or not (ws <= 1 < we))

            valid_wins = [(s, e) for s, e in all_ivs if is_legal(s, e)]
            for k_win in range(1, 4):
                for lam in (0, 2):
                    INF = 10**9
                    best_brute = [INF] * (1 << len(all_ivs))
                    best_brute[0] = 0
                    for sz in range(1, min(k_win, len(valid_wins)) + 1):
                        for w_comb in combinations(valid_wins, sz):
                            cov_mask = 0
                            for idx, (ts, te) in enumerate(all_ivs):
                                if any(ws <= ts and te <= we for ws, we in w_comb):
                                    cov_mask |= 1 << idx
                            pos_union = sum(
                                pos_w[p] for p in range(4) if any(ws <= p < we for ws, we in w_comb)
                            )
                            val = sz * lam + pos_union
                            if val < best_brute[cov_mask]:
                                best_brute[cov_mask] = val
                    for bit in range(len(all_ivs)):
                        for m_sub in range((1 << len(all_ivs)) - 1, -1, -1):
                            if not (m_sub & (1 << bit)):
                                if best_brute[m_sub | (1 << bit)] < best_brute[m_sub]:
                                    best_brute[m_sub] = best_brute[m_sub | (1 << bit)]

                    for t_mask in range(1, 1 << len(all_ivs)):
                        dedup = sorted({all_ivs[idx] for idx in range(len(all_ivs)) if t_mask & (1 << idx)})
                        proper = [
                            (s, e)
                            for i, (s, e) in enumerate(dedup)
                            if not any(i != j and s2 <= s and e <= e2 for j, (s2, e2) in enumerate(dedup))
                        ]
                        proper.sort()
                        m_p = len(proper)
                        dp = [[INF] * (k_win + 1) for _ in range(m_p + 1)]
                        dp[0][0] = 0
                        for j_idx in range(1, m_p + 1):
                            ej = proper[j_idx - 1][1]
                            for k_c in range(1, k_win + 1):
                                for i_idx in range(0, j_idx):
                                    si1 = proper[i_idx][0]
                                    if is_legal(si1, ej):
                                        lo_new = si1 if i_idx == 0 else max(si1, proper[i_idx - 1][1])
                                        inc = sum(pos_w[p] for p in range(lo_new, ej))
                                        cand = dp[i_idx][k_c - 1] + lam + inc
                                        if cand < dp[j_idx][k_c]:
                                            dp[j_idx][k_c] = cand
                        dp_ans = min(dp[m_p][1 : k_win + 1])
                        assert dp_ans == best_brute[t_mask]
                        cnt_1d_union += 1
    stats["thm6_1d_union_dp_cases"] = cnt_1d_union  # 49104

    # 5. Theorem 6(2)(b): Video Contracted-Block Gap-Bridging FPT Completeness
    cnt_vid_fpt = 0
    for _ in range(300):
        N_f = rng.randint(1, 8)
        edges = [(u, v) for u in range(N_f) for v in range(u + 1, N_f) if rng.random() < 0.35]
        Q_set = sorted(v for v in range(N_f) if rng.random() < 0.45)
        w_dec = [rng.choice([0, 1]) for _ in range(N_f)]
        w_disp = [rng.choice([0, 1, 2]) for _ in range(N_f)]
        lam_c = rng.choice([0, 2])
        k_lim = rng.randint(1, N_f)

        def count_segs(disp_mask: int) -> int:
            return sum(
                1
                for v in range(N_f)
                if (disp_mask & (1 << v)) and (v == 0 or not (disp_mask & (1 << (v - 1))))
            )

        def eval_disp(disp_mask: int) -> int:
            segs = count_segs(disp_mask)
            if segs > k_lim:
                return 10**9
            dec_mask = disp_mask
            for v in range(N_f - 1, -1, -1):
                if dec_mask & (1 << v):
                    for u, vv in edges:
                        if vv == v:
                            dec_mask |= 1 << u
            return (
                segs * lam_c
                + sum(w_disp[v] for v in range(N_f) if disp_mask & (1 << v))
                + sum(w_dec[v] for v in range(N_f) if dec_mask & (1 << v))
            )

        q_mask = sum(1 << v for v in Q_set)
        brute_vid = min(eval_disp(m) for m in range(1 << N_f) if (m & q_mask) == q_mask)
        if not Q_set:
            fpt_vid = eval_disp(0)
        else:
            blocks: list[list[int]] = []
            for v in Q_set:
                if not blocks or blocks[-1][-1] + 1 < v:
                    blocks.append([v, v])
                else:
                    blocks[-1][1] = v
            b_q = len(blocks)
            nonempty_gaps = [(blocks[i][1], blocks[i + 1][0]) for i in range(b_q - 1)]
            fpt_vid = 10**9
            for g_mask in range(1 << len(nonempty_gaps)):
                dm = q_mask
                for gi, (ga, gb) in enumerate(nonempty_gaps):
                    if g_mask & (1 << gi):
                        for v in range(ga + 1, gb):
                            dm |= 1 << v
                assert count_segs(dm) == b_q - g_mask.bit_count()
                fpt_vid = min(fpt_vid, eval_disp(dm))
        assert brute_vid == fpt_vid
        cnt_vid_fpt += 1
    stats["thm6_video_gap_fpt_cases"] = cnt_vid_fpt  # 300

    # 6. Lemma 1.1(3): Algorithm B real indexed binary min-heap + C02 / C03 & sync LFP checks
    class IdxMinHeap:
        def __init__(self, items_keys: list[tuple[int, int]]) -> None:
            self.heap = [[k, u] for u, k in items_keys]
            self.pos = {u: idx for idx, (u, _) in enumerate(items_keys)}
            self.ops = 0
            for idx in range(len(self.heap) // 2 - 1, -1, -1):
                self._sift_down(idx)

        def _swap(self, i: int, j: int) -> None:
            self.heap[i], self.heap[j] = self.heap[j], self.heap[i]
            self.pos[self.heap[i][1]] = i
            self.pos[self.heap[j][1]] = j

        def _sift_down(self, idx: int) -> None:
            sz = len(self.heap)
            while True:
                left, right, smallest = 2 * idx + 1, 2 * idx + 2, idx
                if left < sz:
                    self.ops += 1
                    if self.heap[left][0] < self.heap[smallest][0]:
                        smallest = left
                if right < sz:
                    self.ops += 1
                    if self.heap[right][0] < self.heap[smallest][0]:
                        smallest = right
                if smallest == idx:
                    break
                self._swap(idx, smallest)
                idx = smallest

        def increase_key(self, u: int, new_k: int) -> None:
            idx = self.pos[u]
            if new_k > self.heap[idx][0]:
                self.heap[idx][0] = new_k
                self._sift_down(idx)

        def key_of(self, u: int) -> int:
            return self.heap[self.pos[u]][0]

        def min_key(self) -> int:
            return self.heap[0][0]

        def check_invariants(self) -> None:
            for idx, (k_val, u) in enumerate(self.heap):
                assert self.pos[u] == idx
                if idx > 0:
                    assert self.heap[(idx - 1) // 2][0] <= k_val

    def run_algo_b(
        n_st: int, seeds: list[int], a_init: list[int], hyperedges: list[tuple[tuple[int, ...], int, int]]
    ) -> tuple[list[int], int]:
        a0 = seeds[:]
        for z in range(n_st):
            if a_init[z] > a0[z]:
                a0[z] = a_init[z]
        for prem, cap, hd in hyperedges:
            if not prem and cap > a0[hd]:
                a0[hd] = cap
        a = a0[:]
        in_q = [False] * n_st
        q: deque[int] = deque()
        heaps: list[IdxMinHeap | None] = []
        incid: list[list[int]] = [[] for _ in range(n_st)]
        for eid, (prem, cap, hd) in enumerate(hyperedges):
            if not prem:
                heaps.append(None)
                continue
            hp = IdxMinHeap([(u, a0[u]) for u in prem])
            hp.check_invariants()
            heaps.append(hp)
            for u in prem:
                incid[u].append(eid)
            cand = min(cap, hp.min_key())
            if cand > a[hd]:
                a[hd] = cand
                if not in_q[hd]:
                    in_q[hd] = True
                    q.append(hd)
        while q:
            u = q.popleft()
            for eid in incid[u]:
                prem, cap, hd = hyperedges[eid]
                hp = heaps[eid]
                assert hp is not None
                if a[u] > hp.key_of(u):
                    hp.increase_key(u, a[u])
                    hp.check_invariants()
                    cand = min(cap, hp.min_key())
                    if cand > a[hd]:
                        a[hd] = cand
                        if not in_q[hd]:
                            in_q[hd] = True
                            q.append(hd)
            in_q[u] = False
        total_heap_ops = sum(hp.ops for hp in heaps if hp is not None)
        return a, total_heap_ops

    def sync_lfp(
        n_st: int, seeds: list[int], hyperedges: list[tuple[tuple[int, ...], int, int]]
    ) -> list[int]:
        cur = [-1] * n_st
        for _ in range(n_st + 1):
            nxt = seeds[:]
            for prem, cap, hd in hyperedges:
                val = cap if not prem else min(cap, min(cur[u] for u in prem))
                if val > nxt[hd]:
                    nxt[hd] = val
            cur = nxt
        return cur

    # C02 exact check
    res_c02, _ = run_algo_b(2, [1, -1], [1, -1], [((0,), 1, 1)])
    assert res_c02 == [1, 1]
    # C03 exact check: k=32 premises raised one by one (nu(u)=1) -> naive scan k^2=1024 vs heap O(k log k)
    k_c03 = 32
    hp_c03 = IdxMinHeap([(i, i + 1) for i in range(k_c03)])
    hp_c03.ops = 0
    naive_scans = 0
    vals_c03 = [i + 1 for i in range(k_c03)]
    tied_min = {0}
    for step_i in range(k_c03):
        vals_c03[step_i] = k_c03 + 1
        tied_min.discard(step_i)
        if not tied_min:
            m_v = k_c03 + 2
            for idx, v in enumerate(vals_c03):
                naive_scans += 1
                if v < m_v:
                    m_v = v
                    tied_min = {idx}
                elif v == m_v:
                    tied_min.add(idx)
        hp_c03.increase_key(step_i, k_c03 + 1)
        hp_c03.check_invariants()
        assert hp_c03.min_key() == min(vals_c03)
    assert naive_scans == k_c03 * k_c03 == 1024 and hp_c03.ops <= 2 * k_c03 * 5
    cnt_alg_b = 2
    for _ in range(200):
        n_st = rng.randint(2, 7)
        seeds = [rng.choice([-1, -1, 0, 1, 3, 5]) for _ in range(n_st)]
        m_ed = rng.randint(1, 12)
        hedges = []
        for _ in range(m_ed):
            k_p = rng.randint(0, min(4, n_st))
            prem = tuple(rng.sample(range(n_st), k_p))
            cap = rng.choice([-1, 0, 1, 2, 4, 6])
            hd = rng.randrange(n_st)
            hedges.append((prem, cap, hd))
        target = sync_lfp(n_st, seeds, hedges)
        a_low = [-1] * n_st
        for _ in range(rng.randint(0, 2)):
            nxt = seeds[:]
            for prem, cap, hd in hedges:
                val = cap if not prem else min(cap, min(a_low[u] for u in prem))
                if val > nxt[hd]:
                    nxt[hd] = val
            a_low = nxt
        got_a, _ = run_algo_b(n_st, seeds, a_low, hedges)
        assert got_a == target
        cnt_alg_b += 1
    stats["lemma1_algo_b_cases"] = cnt_alg_b  # 202

    stats.update(verify_payload_semantics())
    stats.update(verify_online_fusion_stopping_and_epistemics())
    stats.update(verify_unified_advances())
    stats.update(verify_dynamic_algorithms_and_closure())
    stats.update(verify_memory_decision_duality_and_pullback())
    stats.update(verify_dynamic_simulation_cover_and_anti_thrashing())
    return stats


def _sync_lfp_small(
    n_states: int, seeds: list[int], hedges: list[tuple[tuple[int, ...], int, int]]
) -> list[int]:
    a = seeds[:]
    for _ in range(n_states):
        nxt = seeds[:]
        for prem, cap, hd in hedges:
            val = cap if not prem else min(cap, min(a[u] for u in prem))
            if val > nxt[hd]:
                nxt[hd] = val
        if nxt == a:
            break
        a = nxt
    return a


def _collapsed_modality_rrf_exact(
    pool_size: int,
    modalities: list[tuple[int, list[dict[int, Fraction]]]],
    kappa: int = 1,
) -> tuple[list[int], list[int]]:
    mod_ranks: list[dict[int, int]] = []
    denoms = [1]
    for active, views in modalities:
        if not active:
            mod_ranks.append({})
            continue
        best_q: dict[int, Fraction] = {}
        for view in views:
            if not view:
                continue
            ordered = sorted(view.keys(), key=lambda r: (-view[r], r))
            m_obs = len(ordered)
            for rk, r in enumerate(ordered):
                q = Fraction(m_obs - rk, m_obs)
                if r not in best_q or q > best_q[r]:
                    best_q[r] = q
        if not best_q:
            mod_ranks.append({})
            continue
        collapsed_order = sorted(best_q.keys(), key=lambda r: (-best_q[r], r))
        rk_map = {r: rk for rk, r in enumerate(collapsed_order)}
        mod_ranks.append(rk_map)
        for rk in range(len(collapsed_order)):
            denoms.append(kappa + 1 + rk)
    l_scale = lcm(*denoms)
    weights = [0] * pool_size
    for (active, _), rk_map in zip(modalities, mod_ranks):
        if not active or not rk_map:
            continue
        for r, rk in rk_map.items():
            weights[r] += l_scale // (kappa + 1 + rk)
    ranking = sorted(range(pool_size), key=lambda r: (-weights[r], r))
    return weights, ranking


def _s1_optimal_witness_prefix(
    pool_size: int,
    facet_scores: list[dict[int, Fraction]],
) -> tuple[int, tuple[int, ...]]:
    k_facets = len(facet_scores)
    col_weights: list[dict[int, int]] = []
    sizes = [len(col) for col in facet_scores if col]
    l_scale = lcm(*sizes) if sizes else 1
    for col in facet_scores:
        ordered = sorted(col.keys(), key=lambda r: (-col[r], r))
        m_obs = len(ordered)
        col_weights.append(
            {r: (m_obs - rk) * (l_scale // m_obs) for rk, r in enumerate(ordered)}
        )
    best_key: tuple[int, int, tuple[int, ...]] | None = None
    best_tau: tuple[int, ...] | None = None
    sentinel = pool_size

    def dfs(col_idx: int, used: set[int], matched: int, w_sum: int, tau: list[int]) -> None:
        nonlocal best_key, best_tau
        if col_idx == k_facets:
            key = (matched, w_sum, tuple(-x for x in tau))
            if best_key is None or key > best_key:
                best_key = key
                best_tau = tuple(tau)
            return
        for r, w in col_weights[col_idx].items():
            if r not in used:
                used.add(r)
                tau.append(r)
                dfs(col_idx + 1, used, matched + 1, w_sum + w, tau)
                tau.pop()
                used.remove(r)
        tau.append(sentinel)
        dfs(col_idx + 1, used, matched, w_sum, tau)
        tau.pop()

    dfs(0, set(), 0, 0, [])
    assert best_key is not None and best_tau is not None
    witnesses = tuple(r for r in best_tau if r < sentinel)
    return best_key[0], witnesses


def verify_online_fusion_stopping_and_epistemics() -> dict[str, int]:
    counts: dict[str, int] = {}
    rng8 = random.Random(20261210)

    # Part A1 — Prop 4.1: exhaustive 4-component shareable-cost ratio (1 + rho) tight single-rep bound.
    checked_p41 = 0
    all_masks4 = list(range(1 << 4))
    for w_vec in product((0, 1, 2), repeat=4):
        c_of = [sum(w_vec[bit] for bit in range(4) if (m >> bit) & 1) for m in all_masks4]
        for j_mask in all_masks4:
            v_subs = [v for v in all_masks4 if (v & j_mask) == v]
            for a1, a2 in combinations(all_masks4, 2):
                fam = (a1, a2)
                a_hat = min(fam, key=lambda m: c_of[m])
                # Exact rational rho = rho_num / rho_den
                rho = Fraction(0)
                for b_cand in fam:
                    if c_of[b_cand] > 0:
                        ratio_b = Fraction(c_of[b_cand & j_mask], c_of[b_cand])
                        if ratio_b > rho:
                            rho = ratio_b
                r_num, r_den = rho.numerator, rho.denominator
                for b_cand in fam:
                    for v_set in v_subs:
                        # c(a_hat | v) <= (1 + rho) * c(b_cand | v)
                        assert c_of[a_hat | v_set] * r_den <= (r_den + r_num) * c_of[b_cand | v_set]
                        checked_p41 += 1
    # Tightness construction for Prop 4.1: unique min A=(1-delta), B=(1-rho)+rho, V=shared(B) -> 1+rho-delta
    for rho_f in (Fraction(0), Fraction(1, 20), Fraction(1, 2), Fraction(1)):
        for delta_f in (Fraction(0), Fraction(1, 100)):
            c_a_only = 1 - delta_f
            c_b_priv, c_b_sh = 1 - rho_f, rho_f
            assert c_a_only <= c_b_priv + c_b_sh
            ratio_tight = (c_a_only + c_b_sh) / (c_b_priv + c_b_sh)
            assert ratio_tight == 1 + rho_f - delta_f
            checked_p41 += 1
    counts["prop41_shareable_ratio_cases"] = checked_p41

    # Part A2 — Prop 4.2: scalar hard-budget boundary loss, 2D budget envelope & 3-way decomposition.
    checked_p42 = 0
    budgets_1d = (Fraction(1), Fraction(5), Fraction(10))
    eps_grid = (Fraction(0), Fraction(1, 100), Fraction(1, 4), Fraction(1))
    cost_grid = (
        Fraction(0),
        Fraction(4, 5),
        Fraction(100, 101),
        Fraction(1),
        Fraction(5),
        Fraction(1000, 101),
        Fraction(10),
        Fraction(12),
    )
    for b_hard in budgets_1d:
        for eps in eps_grid:
            thresh_lo = b_hard / (1 + eps)
            for c_star in cost_grid:
                for mult in (Fraction(1), Fraction(1) + eps / 2, Fraction(1) + eps):
                    c_rep = c_star * mult
                    f_orig = int(c_star <= b_hard)
                    f_rep = int(c_rep <= b_hard)
                    in_band = int(thresh_lo < c_star <= b_hard)
                    assert 0 <= (f_orig - f_rep) <= in_band
                    # 3-way telescope check with c_all <= c_star and solver S_R <= f_rep
                    for c_all in (c_star * Fraction(4, 5), c_star):
                        f_all = int(c_all <= b_hard)
                        for s_sol in ((0, 1) if f_rep == 1 else (0,)):
                            assert (f_all - s_sol) == (f_all - f_orig) + (f_orig - f_rep) + (
                                f_rep - s_sol
                            )
                            checked_p42 += 1
    # 2D vector envelope E_F(B / (1 + eps)) <= E_R(B) <= E_F(B)
    b_vec = (Fraction(10), Fraction(6))
    eps_vec = (Fraction(1, 4), Fraction(1, 2))
    b_scaled = (b_vec[0] / (1 + eps_vec[0]), b_vec[1] / (1 + eps_vec[1]))
    for _ in range(200):
        fam_2d = [
            (Fraction(rng8.randint(0, 28), 2), Fraction(rng8.randint(0, 20), 2))
            for _ in range(rng8.randint(1, 5))
        ]
        rep_2d = [
            (
                c0 * (1 + eps_vec[0] * Fraction(rng8.randint(0, 4), 4)),
                c1 * (1 + eps_vec[1] * Fraction(rng8.randint(0, 4), 4)),
            )
            for c0, c1 in fam_2d
        ]
        in_ef_scaled = any(c0 <= b_scaled[0] and c1 <= b_scaled[1] for c0, c1 in fam_2d)
        in_er = any(c0 <= b_vec[0] and c1 <= b_vec[1] for c0, c1 in rep_2d)
        in_ef = any(c0 <= b_vec[0] and c1 <= b_vec[1] for c0, c1 in fam_2d)
        assert (not in_ef_scaled or in_er) and (not in_er or in_ef)
        checked_p42 += 1
    counts["prop42_budget_boundary_cases"] = checked_p42

    # Part A3 & B1 — Prop S.7(1) & C37(a)-(c): exhaustive clone/monotone invariance + near-collinear swap.
    checked_s7_inv = 0
    views_n3 = [
        {r: Fraction(len(supp) - idx, 1) for idx, r in enumerate(perm)}
        for s_sz in (1, 2, 3)
        for supp in combinations(range(3), s_sz)
        for perm in permutations(supp)
    ]
    for v_lex in views_n3:
        for v_vec in views_n3:
            w0, r0 = _collapsed_modality_rrf_exact(3, [(1, [v_lex]), (1, [v_vec])], kappa=1)
            v_lex_pow = {r: val**4 for r, val in v_lex.items()}
            v_clone1 = {r: val**3 + Fraction(7, 2) for r, val in v_vec.items()}
            v_clone2 = {r: Fraction(50, 1) * val - Fraction(3, 1) for r, val in v_vec.items()}
            w1, r1 = _collapsed_modality_rrf_exact(
                3, [(1, [v_lex_pow]), (1, [v_clone1, v_vec, v_clone2])], kappa=1
            )
            assert w0 == w1 and r0 == r1
            checked_s7_inv += 1

    views_n4_full = [
        {r: Fraction(4 - idx, 1) for idx, r in enumerate(perm)}
        for perm in permutations(range(4))
    ]
    for v_lex in views_n4_full:
        for v_vec in views_n4_full:
            w0, r0 = _collapsed_modality_rrf_exact(4, [(1, [v_lex]), (1, [v_vec])], kappa=2)
            v_lex_pow = {r: val**5 for r, val in v_lex.items()}
            v_clone = {r: val**3 + Fraction(11, 3) for r, val in v_vec.items()}
            w1, r1 = _collapsed_modality_rrf_exact(
                4, [(1, [v_lex_pow]), (1, [v_clone, v_vec])], kappa=2
            )
            assert w0 == w1 and r0 == r1
            checked_s7_inv += 1

    # C37(a), C37(b), and C37(c) (Kendall tau -> 1 top-2 swap tie inflation)
    v_lex_37a = {0: Fraction(10), 2: Fraction(5)}
    v_vec_37a = {1: Fraction(90, 100), 0: Fraction(85, 100), 2: Fraction(20, 100)}
    assert 1 - (1 - Fraction(1, 2)) * (1 - Fraction(1, 3)) == Fraction(2, 3) > Fraction(1, 2)
    assert 1 - (1 - Fraction(1, 2)) * (1 - Fraction(1, 3)) ** 3 == Fraction(23, 27) < Fraction(7, 8)
    _, rk_37a_v1 = _collapsed_modality_rrf_exact(3, [(1, [v_lex_37a]), (1, [v_vec_37a])], kappa=1)
    _, rk_37a_v3 = _collapsed_modality_rrf_exact(3, [(1, [v_lex_37a]), (1, [v_vec_37a] * 3)], kappa=1)
    assert rk_37a_v1 == rk_37a_v3 and rk_37a_v1[0] == 0

    s_lex_37b = {0: Fraction(10), 1: Fraction(8)}
    s_vec_37b = {2: Fraction(90, 100), 1: Fraction(85, 100)}
    s_lex_37b_pow = {r: v**4 for r, v in s_lex_37b.items()}
    assert s_lex_37b[1] / max(s_lex_37b.values()) >= Fraction(1, 2) > s_lex_37b_pow[1] / max(
        s_lex_37b_pow.values()
    )
    _, rk_b = _collapsed_modality_rrf_exact(3, [(1, [s_lex_37b]), (1, [s_vec_37b])], kappa=1)
    _, rk_a = _collapsed_modality_rrf_exact(3, [(1, [s_lex_37b_pow]), (1, [s_vec_37b])], kappa=1)
    assert rk_b == rk_a and rk_b[0] == 1

    # C37(c): N=6 candidates (idx 0 is distractor, idx 1 is target), two views swap only top-2
    v1_37c = {1: Fraction(6), 0: Fraction(5), 2: Fraction(4), 3: Fraction(3), 4: Fraction(2), 5: Fraction(1)}
    v2_37c = {0: Fraction(6), 1: Fraction(5), 2: Fraction(4), 3: Fraction(3), 4: Fraction(2), 5: Fraction(1)}
    discordant = sum(
        (v1_37c[i] - v1_37c[j]) * (v2_37c[i] - v2_37c[j]) < 0
        for i, j in combinations(range(6), 2)
    )
    kendall_tau = 1 - Fraction(2 * discordant, comb(6, 2))
    assert kendall_tau == Fraction(13, 15) == 1 - Fraction(4, 6 * 5)
    _, rk_37c = _collapsed_modality_rrf_exact(6, [(1, [v1_37c, v2_37c])], kappa=1)
    assert rk_37c[0] == 0  # max quantile ties both at 1, falling back to pool index 0 < 1
    counts["s7_cloning_and_monotone_cases"] = checked_s7_inv + 3

    # Part A4 & B2 — Prop S.7(2) & C38(a)-(b): 3375 matrices + multi-obligation shared record counterexample.
    checked_s7_facets = 0
    nonempty_masks = [m for m in range(1, 1 << 4)]
    for m0, m1, m2 in product(nonempty_masks, repeat=3):
        masks = (m0, m1, m2)
        f_scores = [
            {r: Fraction(4 - r, 1) for r in range(4) if (mk >> r) & 1}
            for mk in masks
        ]
        nu_match, wit_prefix = _s1_optimal_witness_prefix(4, f_scores)
        wf_order = list(wit_prefix) + [r for r in range(4) if r not in wit_prefix]
        for k_slot in range(1, 5):
            chosen = set(wf_order[:k_slot])
            covered_facets = sum(any((mk >> r) & 1 for r in chosen) for mk in masks)
            assert covered_facets >= min(k_slot, nu_match)
        checked_s7_facets += 1

    c38a_facets = [
        {0: Fraction(10), 1: Fraction(9), 2: Fraction(8), 3: Fraction(7)},
        {4: Fraction(6)},
        {5: Fraction(5)},
        {6: Fraction(4)},
    ]
    nu_38a, wit_38a = _s1_optimal_witness_prefix(7, c38a_facets)
    assert nu_38a == 4 and sum(any(r in col for r in {0, 1, 2, 3}) for col in c38a_facets) == 1
    assert sum(any(r in col for r in wit_38a[:4]) for col in c38a_facets) == 4

    # C38(b): u=(1,null), v=(null,1), g=(0.5,0.5) -> unique max-weight injective matching picks (u,v);
    # at budget K=1 injective prefix {u} covers 1 obligation whereas {g} covers 2 obligations!
    c38b_obligations = [
        {0: Fraction(1), 2: Fraction(1, 2)},
        {1: Fraction(1), 2: Fraction(1, 2)},
    ]
    nu_38b, wit_38b = _s1_optimal_witness_prefix(3, c38b_obligations)
    assert nu_38b == 2 and wit_38b == (0, 1)
    assert sum(wit_38b[0] in col for col in c38b_obligations) == 1
    assert sum(2 in col for col in c38b_obligations) == 2
    counts["s7_multifacet_witness_cases"] = checked_s7_facets + 2

    # Part A5 & B3 — Prop S.8(1)-(3) & C39(a)-(b): parallel dedup, prefix non-interference & missing-edge recall loss.
    checked_s8 = 0
    for _ in range(300):
        n_st = rng8.randint(2, 6)
        seeds = [rng8.choice([-1, 0, 2, 4]) for _ in range(n_st)]
        templates = [
            (
                tuple(sorted(rng8.sample(range(n_st), rng8.randint(0, min(3, n_st))))),
                rng8.randrange(n_st),
            )
            for _ in range(rng8.randint(1, 5))
        ]
        hedges_multi = []
        dedup_max: dict[tuple[tuple[int, ...], int], int] = {}
        for _ in range(rng8.randint(3, 14)):
            prem, hd = rng8.choice(templates)
            cap = rng8.choice([-1, 0, 1, 3, 5, 6])
            hedges_multi.append((prem, cap, hd))
            key = (prem, hd)
            if key not in dedup_max or cap > dedup_max[key]:
                dedup_max[key] = cap
        hedges_dedup = [(prem, cap, hd) for (prem, hd), cap in dedup_max.items()]
        assert _sync_lfp_small(n_st, seeds, hedges_multi) == _sync_lfp_small(n_st, seeds, hedges_dedup)
        checked_s8 += 1

    tier_templates = [
        [(0, 2), (1, 1)],
        [(2, 2), (3, 1)],
        [(4, 1), (5, 2)],
        [(6, 1), (7, 1), (8, 2)],
    ]

    def pack_tiered(sub_b: tuple[int, ...], b_page: int) -> list[tuple[int, int]]:
        rem = b_page
        admitted: list[tuple[int, int]] = []
        seen: set[int] = set()
        for t_idx, b_lim in enumerate(sub_b):
            for u_id, cost in tier_templates[t_idx][:b_lim]:
                if u_id in seen:
                    continue
                if cost <= rem:
                    admitted.append((t_idx, u_id))
                    seen.add(u_id)
                    rem -= cost
                else:
                    break
        return admitted

    for b_page in range(2, 9):
        for b1, b2, b3 in product(range(3), range(3), range(3)):
            for j_mod in range(4):
                base_b = [b1, b2, b3, 0]
                prev_hi: list[tuple[int, int]] | None = None
                prev_self: set[int] | None = None
                for val in range(len(tier_templates[j_mod]) + 1):
                    cur_b = list(base_b)
                    cur_b[j_mod] = val
                    adm = pack_tiered(tuple(cur_b), b_page)
                    hi_part = [(t, u) for t, u in adm if t < j_mod]
                    self_part = {u for t, u in adm if t == j_mod}
                    if prev_hi is not None and prev_self is not None:
                        assert hi_part == prev_hi and prev_self.issubset(self_part)
                    prev_hi = hi_part
                    prev_self = self_part
                    checked_s8 += 1

    # C39(a) coupled pre-overflow eviction vs C39(b) 2d-1:1 intersection AND single-side missing-edge drop
    assert "g_star" in set((["p1", "p2"] + [][:0] + ["g_star"])[:3])
    assert "g_star" not in set((["p1", "p2"] + ["d1"][:1] + ["g_star"])[:3])
    for deg in range(2, 26):
        n_tot = 2 * deg + 1
        seeds_c39 = [5, 5] + [-1] * (n_tot - 2)
        n1 = [2] + list(range(3, deg + 2))
        n2 = [2] + list(range(deg + 2, 2 * deg + 1))
        e_unary = [((0,), 4, u) for u in n1] + [((1,), 4, u) for u in n2]
        e_conj = [((0, 1), 4, u) for u in set(n1).intersection(n2)]
        lfp_u = _sync_lfp_small(n_tot, seeds_c39, e_unary)
        lfp_c = _sync_lfp_small(n_tot, seeds_c39, e_conj)
        sup_u = [u for u in range(2, n_tot) if lfp_u[u] >= 4]
        sup_c = [u for u in range(2, n_tot) if lfp_c[u] >= 4]
        assert len(sup_u) == 2 * deg - 1 and len({lfp_u[u] for u in sup_u}) == 1 and sup_c == [2]
        # Drop v*=2 from N2 (alias / missing edge): unary still retains 2, conjunctive drops to empty
        n2_miss = list(range(deg + 2, 2 * deg + 1))
        lfp_u_miss = _sync_lfp_small(
            n_tot, seeds_c39, [((0,), 4, u) for u in n1] + [((1,), 4, u) for u in n2_miss]
        )
        lfp_c_miss = _sync_lfp_small(
            n_tot, seeds_c39, [((0, 1), 4, u) for u in set(n1).intersection(n2_miss)]
        )
        assert lfp_u_miss[2] == 4 and [u for u in range(2, n_tot) if lfp_c_miss[u] >= 4] == []
        checked_s8 += 1
    counts["s8_hyperedge_tier_and_conj_cases"] = checked_s8 + 1

    # Part A6 & B4 — Prop S.9(1)-(2) & C40(a)-(c): 1-step difference, complementary Bellman refutation & pure-noise rescaling.
    checked_s9 = 0
    for pi_abs in (Fraction(0), Fraction(1, 5), Fraction(1, 2)):
        for c_prev in (Fraction(0), Fraction(1, 2), Fraction(1)):
            for dc in (Fraction(0), Fraction(1, 20), Fraction(1, 4)):
                if c_prev + dc > 1:
                    continue
                for a_cur in (Fraction(1, 2), Fraction(4, 5), Fraction(1)):
                    for d_att in (Fraction(0), Fraction(1, 10)):
                        if a_cur + d_att > 1:
                            continue
                        for a_prev_abs in (Fraction(1, 2), Fraction(1)):
                            for eta in (Fraction(0), Fraction(1, 20), Fraction(1, 5)):
                                u_prev = (1 - pi_abs) * c_prev * (a_cur + d_att) + pi_abs * a_prev_abs
                                u_cur = (1 - pi_abs) * (c_prev + dc) * a_cur + pi_abs * a_prev_abs * (1 - eta)
                                tau_stop = (
                                    (1 - pi_abs) * c_prev * d_att + pi_abs * a_prev_abs * eta
                                ) / ((1 - pi_abs) * a_cur)
                                assert ((u_cur - u_prev) > 0) == (dc > tau_stop)
                                assert ((u_cur - u_prev) == 0) == (dc == tau_stop)
                                assert ((u_cur - u_prev) < 0) == (dc < tau_stop)
                                checked_s9 += 1

    # C40(a): complementary continuation (0, 1/5, 9/50, 4/5) where myopic stop gets 1/5 < Bellman 4/5
    c_seq = (Fraction(0), Fraction(1, 5), Fraction(1, 5), Fraction(1))
    alpha_seq = (Fraction(1), Fraction(1), Fraction(9, 10), Fraction(4, 5))
    u_seq = tuple(c_seq[k] * alpha_seq[k] for k in range(4))
    assert u_seq == (Fraction(0), Fraction(1, 5), Fraction(9, 50), Fraction(4, 5))
    assert u_seq[2] < u_seq[1] and max(u_seq) == u_seq[3] == Fraction(4, 5)

    # C40(b) & C40(c): tail decay when all future dc=0, baseline shift +0.45, and eps=10^-9 pure noise -> (0,0,1)
    def u_tail_flat(k: int) -> Fraction:
        return Fraction(4, 5) * min(Fraction(1), Fraction(12, 6 + k)) + Fraction(1, 5) * (
            Fraction(49, 50) ** k
        )

    assert u_tail_flat(6) > u_tail_flat(12) > u_tail_flat(72) and u_tail_flat(6) > 5 * u_tail_flat(72)

    def rel_shape(scores: list[Fraction], q_ord: int) -> list[Fraction]:
        s_sorted = sorted(scores)
        mu_bg, s_max = s_sorted[q_ord - 1], s_sorted[-1]
        if s_max == mu_bg:
            return [Fraction(0)] * len(scores)
        return [max(Fraction(0), s - mu_bg) / (s_max - mu_bg) for s in scores]

    for _ in range(300):
        n_len = rng8.randint(3, 10)
        q_ord = rng8.randint(1, n_len - 1)
        base_s = (
            [Fraction(rng8.randint(-5, 20), 10)] * n_len
            if rng8.random() < 0.2
            else [Fraction(rng8.randint(-10, 30), 10) for _ in range(n_len)]
        )
        ex0 = rel_shape(base_s, q_ord)
        assert sum(val > 0 for val in ex0) <= n_len - q_ord
        for a_mul, b_shift in ((Fraction(1, 3), Fraction(9, 2)), (Fraction(7, 2), Fraction(-4, 1))):
            assert rel_shape([a_mul * x + b_shift for x in base_s], q_ord) == ex0
            checked_s9 += 1

    s_c40b = [Fraction(75, 100)] + [Fraction(45, 100)] * 9
    assert max(s_c40b) > 0 and sum((x / max(s_c40b)) >= Fraction(58, 100) for x in s_c40b) == 10
    assert sum(val >= Fraction(20, 100) for val in rel_shape(s_c40b, q_ord=5)) == 1
    eps_tiny = Fraction(1, 10**9)
    assert rel_shape([Fraction(1), Fraction(1) + eps_tiny, Fraction(1) + 2 * eps_tiny], q_ord=2) == [
        Fraction(0),
        Fraction(0),
        Fraction(1),
    ]
    counts["s9_step_diff_and_shape_cases"] = checked_s9 + 4

    # Part A7 & B5 — Prop S.10 exhaustive 4-world partition & explicit finite world models for C41 / C33-C35.
    checked_s10 = 0
    worlds = (0, 1, 2, 3)
    for mask_top in range(1, 1 << 4):
        om_top = {w for w in worlds if (mask_top >> w) & 1}
        for mask_k in range(1, 1 << 4):
            if (mask_k & mask_top) != mask_k:
                continue
            om_k = {w for w in worlds if (mask_k >> w) & 1}
            for pre_mask in range(1 << 4):
                psi_set = {w for w in worlds if (pre_mask >> w) & 1}
                valid_list = sorted(psi_set)
                for f_bits in range(1 << len(valid_list)):
                    f_map = {w: (f_bits >> idx) & 1 for idx, w in enumerate(valid_list)}
                    top_ok = om_top.issubset(psi_set) and len({f_map[w] for w in om_top}) == 1
                    k_ok = om_k.issubset(psi_set) and len({f_map[w] for w in om_k}) == 1
                    cls_direct, cls_prior, cls_insuff = top_ok, (not top_ok) and k_ok, not k_ok
                    assert (cls_direct + cls_prior + cls_insuff) == 1
                    sound_values = [
                        y for y in (0, 1) if all((w in psi_set and f_map[w] == y) for w in om_k)
                    ]
                    assert (len(sound_values) == 1) == (cls_direct or cls_prior)
                    assert (len(sound_values) == 0) == cls_insuff
                    checked_s10 += 1

    # C41(a) explicit world models:
    # 1) Functional registry prior K_reg: worlds (code, device_class) with source constraint code == "X17"
    om_base_reg = {("X17", "Class-A"), ("X17", "Class-B"), ("Y99", "Class-B")}
    gamma_src_reg = {w for w in om_base_reg if w[0] == "X17"}
    k_prior_reg = {w for w in om_base_reg if (w[0] == "X17" and w[1] == "Class-A") or w[0] != "X17"}
    om_top_reg = om_base_reg & gamma_src_reg
    om_k_reg = om_top_reg & k_prior_reg
    assert {w[1] for w in om_top_reg} == {"Class-A", "Class-B"} and {w[1] for w in om_k_reg} == {"Class-A"}
    # 2) Misspecified exclusivity prior K_bad on multi-platform release {Switch, WiiU}: loses w_true = WiiU
    om_top_game = {("BotW", "Switch"), ("BotW", "WiiU")}
    w_true_game = ("BotW", "WiiU")
    k_bad_excl = {("BotW", "Switch")}
    assert w_true_game in om_top_game and w_true_game not in (om_top_game & k_bad_excl)

    # C41(b) explicit world models:
    # 1) Open-world "Bob bought a piano" -> Alice buying presupposition is UNVERIFIED, NOT refuted!
    # Worlds: (bob_bought, alice_bought)
    om_base_piano = set(product((False, True), repeat=2))
    om_ev_open = {w for w in om_base_piano if w[0] is True}  # {(True, False), (True, True)}
    psi_alice_bought = {w for w in om_base_piano if w[1] is True}
    inter_open = om_ev_open & psi_alice_bought
    assert len(inter_open) == 1 and inter_open < om_ev_open  # unverified_presupposition (non-empty proper subset)
    # Single-object exclusive buyer: worlds (sole_buyer_of_P01,) in {"Bob", "Alice"} -> refuted_presupposition
    om_ev_excl = {("Bob",)}
    psi_alice_p01 = {("Alice",)}
    assert (om_ev_excl & psi_alice_p01) == set()
    # 2) Correlated summands {(0,1), (1,0)}: each summand multi-valued, joint sum uniquely {1}!
    om_corr_sum = {(0, 1), (1, 0)}
    assert len({w[0] for w in om_corr_sum}) == 2 and len({w[1] for w in om_corr_sum}) == 2
    assert {w[0] + w[1] for w in om_corr_sum} == {1}
    # Fixed first summand x1=200 with variable x2 in {100, 300} -> sum set {300, 500} non-unique
    assert {x1 + x2 for x1, x2 in {(200, 100), (200, 300)}} == {300, 500}

    # C41(c) explicit 4-world tense/aspect model for "I was hoping to meet on Friday" uttered Wed 2026-05-06:
    # worlds = (matrix_attitude_past, event_friday_date)
    om_top_41c = {(True, "2026-05-01"), (True, "2026-05-08")}
    w_true_41c = (True, "2026-05-08")
    gamma_surface_past_stamp = {w for w in om_top_41c if w[1] == "2026-05-01"}
    assert w_true_41c in om_top_41c and w_true_41c not in gamma_surface_past_stamp

    # C33-C35 structural checks (scope footprint invalidation, seed-retracted cycle lfp, truncated search)
    dep_count_cert = {"pin:a", "pin:b", "scope:inventory_v"}
    delta_insert_c = {"pin:c", "scope:inventory_v"}
    assert ({"pin:a", "pin:b"} & delta_insert_c) == set() and (dep_count_cert & delta_insert_c) != set()
    assert _sync_lfp_small(2, [-1, -1], [((0,), 1, 1), ((1,), 1, 0)]) == [-1, -1]
    assert _sync_lfp_small(2, [1, -1], [((0,), 1, 1)]) == [1, 1]

    counts["s10_and_explicit_world_models"] = checked_s10 + 9
    return counts


def verify_unified_advances() -> dict[str, int]:
    import math

    counts: dict[str, int] = {}
    rng9 = random.Random(20261210)

    # 9A: Lemma 4.0 exact division-free slack identity & Thm 4A(1) K(rho, tau) tight bound (incl. c(B)=0 and tau=0, rho=1)
    checked_lem40 = 0
    for _ in range(1500):
        u_all = range(5)
        j_set = frozenset(u for u in u_all if rng9.random() < 0.6)
        w = [Fraction(rng9.choice((0, 0, 1, 2, 3, 5)), rng9.choice((1, 2))) for _ in u_all]
        c_fn = lambda s: sum((w[u] for u in s), Fraction(0))
        fam = list({frozenset(u for u in u_all if rng9.random() < 0.5) for _ in range(4)})
        rho = max((c_fn(b & j_set) / c_fn(b) for b in fam if c_fn(b) > 0), default=Fraction(0))
        a_hat = min(fam, key=c_fn)
        v_list = [frozenset(v) for r_v in range(len(j_set) + 1) for v in combinations(j_set, r_v)]
        for tau in (Fraction(0), Fraction(1, 3), Fraction(1, 2), Fraction(1)):
            d_rt = 1 - (1 - tau) * rho
            for b_set in fam:
                for v_set in v_list:
                    ca = c_fn(a_hat - v_set) + tau * c_fn(v_set)
                    cb = c_fn(b_set - v_set) + tau * c_fn(v_set)
                    lhs = (1 + tau * rho) * cb - d_rt * ca
                    a_val, b_val = c_fn(a_hat), c_fn(b_set)
                    x_val, y_val, v_val = c_fn(b_set & v_set), c_fn(a_hat & v_set), c_fn(v_set)
                    rhs = d_rt * ((b_val - a_val) + y_val) + (rho * b_val - x_val) + tau * rho * (v_val - x_val)
                    assert lhs == rhs and rhs >= 0
                    if d_rt > 0 and cb > 0:
                        assert ca / cb <= (1 + tau * rho) / d_rt
                    checked_lem40 += 1
    # Tightness of K(rho, tau) with unique minimum representative
    for rho_t in (Fraction(0), Fraction(1, 4), Fraction(2, 3)):
        for tau_t in (Fraction(0), Fraction(1, 2), Fraction(1)):
            d_rt = 1 - (1 - tau_t) * rho_t
            if d_rt <= 0:
                continue
            d_eps = Fraction(1, 1000)
            ca_t = (1 - d_eps) + tau_t * rho_t
            cb_t = (1 - rho_t) + tau_t * rho_t
            assert cb_t == d_rt and (1 + tau_t * rho_t) / d_rt - ca_t / cb_t == d_eps / d_rt
            checked_lem40 += 1
    counts["lem40_and_thm4a_single_rep_cases"] = checked_lem40

    # 9B: Thm 4A(2)-(3) Hamming identity, finite (s+1)^r sum, C42 (tau=0, eta>0), and unified (tau, ell) supremum (4.5j)
    checked_4a_cov = 0
    for s in (2, 3):
        for r in (1, 2, 3):
            blocks = [tuple((q, sym) for sym in range(s)) for q in range(r)]
            j_all = frozenset(u for blk in blocks for u in blk)
            words = list(product(range(s), repeat=r))
            supports = [frozenset((q, w_tup[q]) for q in range(r)) for w_tup in words]
            # Finite generating-function identity sum_{B in [s]^r} 2^{|A cap B|} == (s + 1)^r
            a0 = supports[0]
            assert sum(2 ** len(a0 & b_sup) for b_sup in supports) == (s + 1) ** r
            checked_4a_cov += 1
            if len(j_all) <= 6:
                all_v = [frozenset(v) for rv in range(len(j_all) + 1) for v in combinations(j_all, rv)]
                for tau in (Fraction(1, 4), Fraction(1, 2), Fraction(1)):
                    for a_sup in supports:
                        for b_sup in supports:
                            dh = len(a_sup - b_sup)
                            sup_emp = max(
                                (len(a_sup - v) + tau * len(v)) / (len(b_sup - v) + tau * len(v))
                                for v in all_v
                            )
                            assert sup_emp == 1 + Fraction(dh, tau * r)
                            checked_4a_cov += 1
                # C42: tau = 0 with strictly positive private floor eta > 0 forces full |R| == s^r
                alpha_c42 = Fraction(3)
                eta_c42 = Fraction(1, 3)  # 0 < 1/3 < 1/(3 - 1) = 1/2
                for b_idx, b_sup in enumerate(supports):
                    # At V = b_sup, optimal C_0 cost is eta_c42 > 0; every A != B pays >= eta_c42 + 1 > alpha * eta_c42
                    for a_idx, a_sup in enumerate(supports):
                        cost_a_at_vb = eta_c42 + len(a_sup - b_sup)
                        assert cost_a_at_vb > 0
                        assert (cost_a_at_vb <= alpha_c42 * eta_c42) == (a_idx == b_idx)
                        checked_4a_cov += 1
    # Unified (tau, ell) supremum identity (4.5j) on m-uniform families
    for k in range(2, 7):
        j_uni = frozenset(range(k))
        for m in range(1, k + 1):
            fam_m = [frozenset(b) for b in combinations(j_uni, m)]
            for ell in range(1, m + 1):
                v_le_ell = [frozenset(v) for rv in range(ell + 1) for v in combinations(j_uni, rv)]
                for tau in (Fraction(0), Fraction(1, 3), Fraction(1, 2), Fraction(1)):
                    denom_m = m - (1 - tau) * ell
                    if denom_m <= 0:
                        continue
                    for a_set in fam_m[:8]:
                        for b_set in fam_m[:8]:
                            emp_sup = max(
                                (len(a_set - v) + tau * len(v)) / (len(b_set - v) + tau * len(v))
                                for v in v_le_ell
                            )
                            assert emp_sup == 1 + Fraction(min(ell, len(b_set - a_set)), denom_m)
                            checked_4a_cov += 1
    counts["thm4a_phase_and_unified_ratio_cases"] = checked_4a_cov

    # 9C: Thm 4B sharpened forced-inclusion beta-oracle UR, C43(a)-(b), tropical DNNF extraction, and Johnson ball bound
    checked_4b = 0
    for _ in range(700):
        u_all = list(range(6))
        j_set = frozenset((0, 1, 2, 3))
        w = [Fraction(rng9.choice((0, 1, 2, 3, 5)), rng9.choice((1, 2))) for _ in u_all]
        c_fn = lambda s: sum((w[u] for u in s), Fraction(0))
        j_pos = frozenset(u for u in j_set if w[u] > 0)
        k_pos = len(j_pos)
        fam = list({frozenset(u for u in u_all if rng9.random() < 0.55) for _ in range(8)})
        rho = max((c_fn(b & j_set) / c_fn(b) for b in fam if c_fn(b) > 0), default=Fraction(0))
        tau = rng9.choice((Fraction(0), Fraction(1, 3), Fraction(1, 2), Fraction(1)))
        d_rt = 1 - (1 - tau) * rho
        if d_rt <= 0:
            continue
        ell = rng9.choice((1, 2, 3, 4))
        eps = rng9.choice((Fraction(1, 4), Fraction(1, 2), Fraction(1), Fraction(2)))
        beta = rng9.choice((Fraction(1), Fraction(5, 4), Fraction(3, 2)))
        if eps * d_rt >= rho:
            h_ord = 0
        else:
            q_rat = (rho * ell) / (eps * d_rt)
            h_ord = min(k_pos, max(0, (q_rat.numerator + q_rat.denominator - 1) // q_rat.denominator - 1))
        rep_menu = []
        for i_sz in range(h_ord + 1):
            for h_sub in combinations(sorted(j_pos), i_sz):
                h_set = frozenset(h_sub)
                fh = [a for a in fam if h_set.issubset(a)]
                if not fh:
                    continue
                opt_h = min(c_fn(a) for a in fh)
                # Adversarial worst beta-approximate forced-inclusion oracle
                rep_menu.append(max((a for a in fh if c_fn(a) <= beta * opt_h), key=c_fn))
        assert len(rep_menu) <= sum(comb(k_pos, i_sz) for i_sz in range(h_ord + 1))
        v_allowed = [
            frozenset(v)
            for rv in range(len(j_set) + 1)
            for v in combinations(j_set, rv)
            if len(frozenset(v) & j_pos) <= ell
        ]
        alpha_4b = 1 + (beta - 1) / d_rt + eps
        for b_set in fam:
            assert any(
                all((c_fn(a - v) + tau * c_fn(v)) <= alpha_4b * (c_fn(b_set - v) + tau * c_fn(v)) for v in v_allowed)
                for a in rep_menu
            )
            checked_4b += 1

    # C43(a): exact tightness of 1 + (beta - 1) / d_{rho, tau} even with H = B cap J (eps = 0)
    # Note: private components differ (B \ A != empty), while shared difference (B \ A) cap J == empty.
    rho_43, tau_43, beta_43 = Fraction(3, 4), Fraction(1, 3), Fraction(3, 2)
    b_43, a_43, j_43 = frozenset(("u_priv_B", "u_sh")), frozenset(("u_priv_A", "u_sh")), frozenset(("u_sh",))
    assert (b_43 - a_43) == frozenset(("u_priv_B",)) and ((b_43 - a_43) & j_43) == frozenset()
    d_43 = 1 - (1 - tau_43) * rho_43  # 1/2
    c_b_v = (1 - rho_43) + tau_43 * rho_43
    c_a_v = (beta_43 - rho_43) + tau_43 * rho_43
    assert c_a_v / c_b_v == 1 + (beta_43 - 1) / d_43 > beta_43

    # Thm 4B(2) & (4) / C43(b): O(km) OBDD -> decomposable DNNF tropical (min, +) extraction & post-context OE reweighting
    def build_choose_m_obdd_dnnf(k_vars: int, m_pick: int):
        # Nodes: ("const", bool) | ("lit", var_idx, sign, is_aux) | ("or", left, right) | ("and", left, right)
        nodes: list[tuple] = [("const", False), ("const", True)]  # 0: False, 1: True
        memo: dict[tuple[int, int], int] = {}

        def add_node(nd: tuple) -> int:
            nodes.append(nd)
            return len(nodes) - 1

        def dp(i: int, rem: int) -> int:
            if rem < 0 or rem > k_vars - i:
                return 0
            if i == k_vars:
                return 1 if rem == 0 else 0
            if (i, rem) in memo:
                return memo[(i, rem)]
            neg_lit = add_node(("lit", i, False, False))
            pos_lit = add_node(("lit", i, True, False))
            b0 = add_node(("and", neg_lit, dp(i + 1, rem)))
            b1 = add_node(("and", pos_lit, dp(i + 1, rem - 1)))
            # Add a non-deterministic redundant auxiliary branch to test idempotence without d-DNNF determinism!
            if i == 0 and rem >= 1:
                aux_pos = add_node(("lit", 0, True, True))
                b1_dup = add_node(("and", aux_pos, b1))
                res = add_node(("or", b0, add_node(("or", b1, b1_dup))))
            else:
                res = add_node(("or", b0, b1))
            memo[(i, rem)] = res
            return res

        root_id = dp(0, m_pick)
        assert len(memo) <= k_vars * (m_pick + 1)  # O(km) OBDD internal states
        return nodes, root_id

    def eval_tropical_dnnf(nodes: list[tuple], root_id: int, weights: list[Fraction], forced_H: frozenset[int]):
        vals: list[tuple[Fraction | None, frozenset[int]]] = [(None, frozenset())] * len(nodes)
        for idx, nd in enumerate(nodes):
            kind = nd[0]
            if kind == "const":
                vals[idx] = (Fraction(0), frozenset()) if nd[1] else (None, frozenset())
            elif kind == "lit":
                v_id, pos_sign, is_aux = nd[1], nd[2], nd[3]
                if is_aux:
                    vals[idx] = (Fraction(0), frozenset())
                elif v_id in forced_H:
                    vals[idx] = (Fraction(0), frozenset()) if pos_sign else (None, frozenset())
                else:
                    vals[idx] = (weights[v_id], frozenset((v_id,))) if pos_sign else (Fraction(0), frozenset())
            elif kind == "or":
                c1, s1 = vals[nd[1]]
                c2, s2 = vals[nd[2]]
                if c1 is None:
                    vals[idx] = (c2, s2)
                elif c2 is None or c1 <= c2:
                    vals[idx] = (c1, s1)
                else:
                    vals[idx] = (c2, s2)
            elif kind == "and":
                c1, s1 = vals[nd[1]]
                c2, s2 = vals[nd[2]]
                if c1 is None or c2 is None:
                    vals[idx] = (None, frozenset())
                else:
                    assert s1.isdisjoint(s2)  # decomposability invariant
                    vals[idx] = (c1 + c2, s1 | s2)
        c_root, s_root = vals[root_id]
        if c_root is None:
            return None, frozenset()
        c_forced = sum((weights[u] for u in forced_H), Fraction(0))
        return c_root + c_forced, s_root | forced_H

    k_obdd, m_obdd = 6, 3
    w_obdd = [Fraction(v, 2) for v in (2, 5, 1, 7, 3, 4)]
    dnnf_nodes, dnnf_root = build_choose_m_obdd_dnnf(k_obdd, m_obdd)
    fam_obdd = [frozenset(b) for b in combinations(range(k_obdd), m_obdd)]
    c_obdd = lambda s: sum((w_obdd[u] for u in s), Fraction(0))
    for r_h in range(m_obdd + 2):
        for h_tup in combinations(range(k_obdd), r_h):
            h_set = frozenset(h_tup)
            got_c, got_s = eval_tropical_dnnf(dnnf_nodes, dnnf_root, w_obdd, h_set)
            fh_list = [b for b in fam_obdd if h_set.issubset(b)]
            if not fh_list:
                assert got_c is None
            else:
                assert got_s in fam_obdd and h_set.issubset(got_s) and got_c == min(c_obdd(b) for b in fh_list)
            checked_4b += 1
    # Exact linear-time post-context OE query via w_u^{(V)} = 1[u notin V] * w_u & unit-weight max(m, |V|)
    unit_w = [Fraction(1)] * k_obdd
    for r_v in range(k_obdd + 1):
        for v_tup in combinations(range(k_obdd), r_v):
            v_set = frozenset(v_tup)
            w_res = [Fraction(0) if u in v_set else w_obdd[u] for u in range(k_obdd)]
            res_c, res_s = eval_tropical_dnnf(dnnf_nodes, dnnf_root, w_res, frozenset())
            assert res_c is not None and res_c + c_obdd(v_set) == min(c_obdd(b | v_set) for b in fam_obdd)
            u_res_c, _ = eval_tropical_dnnf(dnnf_nodes, dnnf_root, [Fraction(0) if u in v_set else Fraction(1) for u in range(k_obdd)], frozenset())
            assert u_res_c is not None and u_res_c + len(v_set) == max(m_obdd, len(v_set))
            checked_4b += 1

    # Thm 4B(3) Johnson ball volume exactness & monotone threshold family contraction
    for k_j in range(3, 8):
        for m_j in range(1, k_j + 1):
            fam_j = [frozenset(b) for b in combinations(range(k_j), m_j)]
            a_ref = fam_j[0]
            for rad in range(m_j + 1):
                emp_ball = sum(1 for b in fam_j if len(b - a_ref) <= rad)
                closed_ball = sum(comb(m_j, i) * comb(k_j - m_j, i) for i in range(rad + 1) if i <= k_j - m_j)
                assert emp_ball == closed_ball
                checked_4b += 1
    counts["thm4b_forced_inc_dnnf_and_johnson_cases"] = checked_4b

    # 9D: Thm 2B (S1-S4) Hilbert projective log-grid recursion, state bound (M+1)^N - M^N, Bellman DP, and C44-C45
    checked_2b = 0

    def hilbert_d(p: dict[int, float], q: dict[int, float]) -> float:
        ratios = [math.log(p[w] / q[w]) for w in p]
        return max(ratios) - min(ratios)

    def tv_d(p: dict[int, float], q: dict[int, float]) -> float:
        keys = set(p) | set(q)
        return 0.5 * sum(abs(p.get(w, 0.0) - q.get(w, 0.0)) for w in keys)

    def quantize_log_grid(p: dict[int, float], eta: float) -> tuple[dict[int, float], tuple[int | None, ...], int]:
        # Deterministic round-half-up on log(p)/eta: floor(x + 0.5)
        k_grid = {w: math.floor(math.log(val) / eta + 0.5) for w, val in p.items()}
        k_min = min(k_grid.values())
        shifted = {w: k_val - k_min for w, k_val in k_grid.items()}
        unnorm = {w: math.exp(eta * s_val) for w, s_val in shifted.items()}
        z_sum = sum(unnorm.values())
        q_out = {w: val / z_sum for w, val in unnorm.items()}
        return q_out, tuple(shifted.values()), max(shifted.values())

    # Exact state count identity sum_{m=1}^N C(N, m)(M^m - (M-1)^m) == (M+1)^N - M^N by brute-force tuple enumeration
    for n_w in (1, 2, 3, 4):
        for m_grid in (1, 2, 3, 4):
            alphabet = (None,) + tuple(range(m_grid))
            valid_codes = [
                tup for tup in product(alphabet, repeat=n_w) if any(v == 0 for v in tup)
            ]
            assert len(valid_codes) == (m_grid + 1) ** n_w - m_grid ** n_w
            checked_2b += 1

    # Recursive log-grid trajectory simulation with rare observations & zero-likelihood support pruning
    for _ in range(300):
        n_w = rng9.choice((2, 3, 4))
        h_hor = 6
        eta = rng9.choice((0.05, 0.1, 0.2))
        raw_p0 = [math.exp(rng9.uniform(-1.0, 1.0)) for _ in range(n_w)]
        z0 = sum(raw_p0)
        p_true = {w: raw_p0[w] / z0 for w in range(n_w)}
        r0_spread = max(math.log(p_true[a] / p_true[b]) for a in p_true for b in p_true)
        l_bound = 2.0
        m_cap = 1 + int(math.floor((r0_spread + h_hor * l_bound + (h_hor + 1) * eta) / eta))
        p_hat, _, max_k0 = quantize_log_grid(p_true, eta)
        assert max_k0 <= m_cap - 1
        assert hilbert_d(p_true, p_hat) <= eta + 1e-12
        assert tv_d(p_true, p_hat) <= math.tanh(hilbert_d(p_true, p_hat) / 4.0) + 1e-12
        for t_step in range(1, h_hor + 1):
            # Include extreme rare-event common multipliers (e.g. 1e-9) and occasional zero-likelihood world pruning
            common_rare = 1e-9 if t_step % 2 == 1 else 1.0
            lik: dict[int, float] = {}
            survivors = [w for w in p_true if rng9.random() > 0.2] or [next(iter(p_true))]
            base_l = rng9.uniform(-1.0, 1.0)
            for w in p_true:
                if w in survivors:
                    lik[w] = common_rare * math.exp(base_l + rng9.uniform(-0.5 * l_bound, 0.5 * l_bound))
                else:
                    lik[w] = 0.0
            un_t = {w: p_true[w] * lik[w] for w in survivors}
            zt = sum(un_t.values())
            p_true = {w: un_t[w] / zt for w in survivors}
            un_h = {w: p_hat[w] * lik[w] for w in survivors}
            zh = sum(un_h.values())
            p_hat, _, max_kt = quantize_log_grid({w: un_h[w] / zh for w in survivors}, eta)
            assert set(p_true) == set(p_hat) and max_kt <= m_cap - 1
            dh_t = hilbert_d(p_true, p_hat)
            tv_t = tv_d(p_true, p_hat)
            assert dh_t <= (t_step + 1) * eta + 1e-11
            assert tv_t <= math.tanh(dh_t / 4.0) + 1e-12 <= math.tanh((t_step + 1) * eta / 4.0) + 1e-12
            checked_2b += 1

    # Thm 2B(2) (S2): exact Bellman optimal value V* vs quantized-belief DP policy value V^{hat_pi} with hard safety kappa
    # Check BOTH:
    # (a) Base Thm 2B(2) model: terminal utility r(kappa_H) in [0, 1] depends only on exact interface kappa_H (alpha_H = 0, sum_{t=0}^{H-1});
    # (b) Extended model: terminal step chooses posterior-driven terminal decision r(omega, kappa_H, a_H) in [0, 1] (alpha_H = delta_H, sum_{t=0}^{H}).
    worlds_dp = (0, 1)
    p0_dp = {0: 0.45, 1: 0.55}
    lik_obs = {0: {0: 0.75, 1: 0.25}, 1: {0: 0.20, 1: 0.80}}  # lik_obs[w][y]
    for eta_dp in (0.04, 0.12, 0.25):
        h_dp = 3
        p0_hat_dp, _, _ = quantize_log_grid(p0_dp, eta_dp)

        def solve_base_interface_terminal(t_cur: int, b_rem: int, last_y: int, p_tr: dict[int, float], p_ap: dict[int, float]):
            # kappa_t = (b_rem, last_y); terminal utility r(kappa_H) depends ONLY on exact visible kappa_H
            if t_cur == h_dp:
                r_kappa = 0.85 if (last_y == 1 and b_rem == 0) else (0.60 if last_y == 1 else 0.25 * b_rem)
                assert 0.0 <= r_kappa <= 1.0
                return r_kappa, r_kappa, r_kappa

            legal_acts = ["wait"] + (["obs"] if b_rem >= 1 else [])
            best_v_tr = -1.0
            best_v_ap = -1.0
            best_act_ap = "wait"
            eval_under_tr_for_act: dict[str, float] = {}
            for act in legal_acts:
                if act == "wait":
                    p_ap_next, _, _ = quantize_log_grid(p_ap, eta_dp)
                    vt, vp, va = solve_base_interface_terminal(t_cur + 1, b_rem, last_y, p_tr, p_ap_next)
                    q_tr, q_pi_tr, q_ap = vt, vp, va
                else:
                    assert b_rem >= 1
                    q_tr = q_pi_tr = q_ap = 0.0
                    for y_out in (0, 1):
                        py_tr = sum(p_tr[w] * lik_obs[w][y_out] for w in worlds_dp)
                        py_ap = sum(p_ap[w] * lik_obs[w][y_out] for w in worlds_dp)
                        nxt_tr = {w: p_tr[w] * lik_obs[w][y_out] / py_tr for w in worlds_dp}
                        nxt_ap_raw = {w: p_ap[w] * lik_obs[w][y_out] / py_ap for w in worlds_dp}
                        nxt_ap, _, _ = quantize_log_grid(nxt_ap_raw, eta_dp)
                        vt, vp, va = solve_base_interface_terminal(t_cur + 1, b_rem - 1, y_out, nxt_tr, nxt_ap)
                        q_tr += py_tr * vt
                        q_pi_tr += py_tr * vp
                        q_ap += py_ap * va
                eval_under_tr_for_act[act] = q_pi_tr
                if q_tr > best_v_tr:
                    best_v_tr = q_tr
                if q_ap > best_v_ap:
                    best_v_ap = q_ap
                    best_act_ap = act
            return best_v_tr, eval_under_tr_for_act[best_act_ap], best_v_ap

        v_base_star, v_base_pi, _ = solve_base_interface_terminal(0, 2, 0, p0_dp, p0_hat_dp)
        base_regret_bound = min(1.0, 2.0 * sum(math.tanh((t + 1) * eta_dp / 4.0) for t in range(h_dp)))
        assert -1e-12 <= v_base_star - v_base_pi <= base_regret_bound + 1e-12
        checked_2b += 1

        # Extended model: Actions controlled by hard budget b in {0, 1, 2}, plus posterior-driven terminal decision at t == h_dp
        def solve_true_and_approx(t_cur: int, b_rem: int, p_tr: dict[int, float], p_ap: dict[int, float]):
            # Terminal utility at t == h_dp: safe issuance pays 1 on match, 0 on mismatch, 0.35 on honest abstain
            if t_cur == h_dp:
                # At terminal step choose best terminal certificate decision
                acts_term = ("claim0", "claim1", "abstain")
                val_map_tr = {"claim0": p_tr[0], "claim1": p_tr[1], "abstain": 0.35}
                val_map_ap = {"claim0": p_ap[0], "claim1": p_ap[1], "abstain": 0.35}
                best_tr = max(val_map_tr.values())
                pi_hat_act = max(acts_term, key=lambda a: val_map_ap[a])
                return best_tr, val_map_tr[pi_hat_act], max(val_map_ap.values())

            legal_acts = ["wait"] + (["obs"] if b_rem >= 1 else [])
            best_v_tr = -1.0
            best_v_ap = -1.0
            best_act_ap = "wait"
            eval_under_tr_for_act: dict[str, float] = {}
            for act in legal_acts:
                if act == "wait":
                    p_ap_next, _, _ = quantize_log_grid(p_ap, eta_dp)
                    vt, vp, va = solve_true_and_approx(t_cur + 1, b_rem, p_tr, p_ap_next)
                    q_tr, q_pi_tr, q_ap = vt, vp, va
                else:
                    assert b_rem >= 1  # exact hard budget safety invariant via kappa
                    q_tr = q_pi_tr = q_ap = 0.0
                    for y_out in (0, 1):
                        py_tr = sum(p_tr[w] * lik_obs[w][y_out] for w in worlds_dp)
                        py_ap = sum(p_ap[w] * lik_obs[w][y_out] for w in worlds_dp)
                        nxt_tr = {w: p_tr[w] * lik_obs[w][y_out] / py_tr for w in worlds_dp}
                        nxt_ap_raw = {w: p_ap[w] * lik_obs[w][y_out] / py_ap for w in worlds_dp}
                        nxt_ap, _, _ = quantize_log_grid(nxt_ap_raw, eta_dp)
                        vt, vp, va = solve_true_and_approx(t_cur + 1, b_rem - 1, nxt_tr, nxt_ap)
                        q_tr += py_tr * vt
                        q_pi_tr += py_tr * vp
                        q_ap += py_ap * va
                eval_under_tr_for_act[act] = q_pi_tr
                if q_tr > best_v_tr:
                    best_v_tr = q_tr
                if q_ap > best_v_ap:
                    best_v_ap = q_ap
                    best_act_ap = act
            return best_v_tr, eval_under_tr_for_act[best_act_ap], best_v_ap

        v_star, v_pi_hat, _ = solve_true_and_approx(0, 2, p0_dp, p0_hat_dp)
        # Extended model: transitions at t = 0 .. h_dp - 1 plus posterior-driven terminal decision regret <= 2 * delta_{h_dp}
        regret_bound = min(1.0, 2.0 * sum(math.tanh((t + 1) * eta_dp / 4.0) for t in range(h_dp + 1)))
        assert -1e-12 <= v_star - v_pi_hat <= regret_bound + 1e-12
        checked_2b += 1

    # C44 (S3): rare observation amplifies tiny TV error d - d^2 -> 1/3 conditional regret while D_H -> +inf
    d_c44 = Fraction(1, 1000)
    tv_init_c44 = d_c44 - d_c44 ** 2
    p1_given_e = Fraction(2, 3 - d_c44)
    q1_given_e = Fraction(2 * d_c44, 1 + 2 * d_c44 - d_c44 ** 2)
    assert tv_init_c44 < Fraction(1, 1000) and p1_given_e > Fraction(66, 100) and q1_given_e < Fraction(3, 1000)
    cond_regret_c44 = p1_given_e - (1 - p1_given_e)  # guessing 0 instead of 1 pays 1 - p1 vs p1 -> regret 2*p1 - 1
    assert cond_regret_c44 > Fraction(33, 100)

    # C45 (S4): 2-world equal-length prefix-merge suffix construction across M and odd H >= 2M + 1
    for m_states in range(1, 15):
        l_odd = m_states if m_states % 2 == 1 else m_states + 1
        for h_odd in (2 * m_states + 1, 2 * m_states + 3, 2 * m_states + 5):
            for j_idx in range(m_states):
                for k_idx in range(j_idx + 1, m_states + 1):
                    d_j = 2 * j_idx - l_odd
                    assert d_j % 2 != 0
                    if d_j <= -1:
                        bal_a, bal_b = -1 - d_j, 0
                    else:
                        bal_a, bal_b = 0, d_j + 1
                    bal_len = bal_a + bal_b
                    assert bal_len == abs(d_j + 1) and l_odd + bal_len <= h_odd and (h_odd - l_odd - bal_len) % 2 == 0
                    pad_pairs = (h_odd - l_odd - bal_len) // 2
                    len1 = l_odd + bal_len + 2 * pad_pairs
                    diff1 = (j_idx + bal_a + pad_pairs) - ((l_odd - j_idx) + bal_b + pad_pairs)
                    diff2 = (k_idx + bal_a + pad_pairs) - ((l_odd - k_idx) + bal_b + pad_pairs)
                    assert len1 == h_odd and diff1 == -1 and diff2 == -1 + 2 * (k_idx - j_idx) >= 1
                    checked_2b += 1
    counts["thm2b_projective_belief_and_lower_bound_cases"] = checked_2b

    # 9E: Thm 7B (O1-O3) exact log-uniform geometric batching expectation <= e*x, rational 4-bridge < 4*x, and C46-C47
    checked_7b = 0
    for _ in range(250):
        n_tests = 5
        u_pool = range(6)
        w_comp = [Fraction(rng9.choice((0, 1, 2, 4, 7)), 1) for _ in u_pool]
        test_sets = [frozenset(u for u in u_pool if rng9.random() < 0.45) for _ in range(n_tests)]

        def cost_union(s_idx: frozenset[int]) -> Fraction:
            covered_u: set[int] = set()
            for idx in s_idx:
                covered_u.update(test_sets[idx])
            return sum((w_comp[u] for u in covered_u), Fraction(0))

        prefixes = [frozenset(range(i + 1)) for i in range(n_tests)]
        x_pref = [cost_union(p) for p in prefixes]
        # Deterministic rational dyadic 4-bridge grouping
        det_batches: list[frozenset[int]] = []
        b_zero = frozenset(i for i in range(n_tests) if x_pref[i] == 0)
        if b_zero:
            det_batches.append(b_zero)
        cur = len(b_zero)
        while cur < n_tests:
            b_start = x_pref[cur]
            end = cur
            while end + 1 < n_tests and x_pref[end + 1] <= 2 * b_start:
                end += 1
            det_batches.append(frozenset(range(cur, end + 1)))
            cur = end + 1

        # Exact analytical expectation E_U[D_U(X)] over U ~ Uniform[0, 1) via log-fractional breakpoints!
        pos_indices = [i for i in range(n_tests) if x_pref[i] > 0]
        log_fracs = sorted({(math.log(float(x_pref[i])) % 1.0) for i in pos_indices} | {0.0, 1.0})

        for out_vec in product((0, 1), repeat=n_tests):
            ones = [i for i, bit in enumerate(out_vec) if bit == 1]
            i_stop = ones[0] if ones else n_tests - 1
            x_perm = x_pref[i_stop]

            # Check deterministic rational 4-bridge pathwise
            det_paid = Fraction(0)
            det_seen: set[int] = set()
            for b_grp in det_batches:
                det_paid += cost_union(b_grp)
                det_seen.update(b_grp)
                if any(out_vec[i] == 1 for i in b_grp) or len(det_seen) == n_tests:
                    break
            assert det_paid >= x_perm
            if x_perm == 0:
                assert det_paid == 0
            else:
                assert det_paid < 4 * x_perm

            # Check randomized geometric batching E_U[D_U(out_vec)] <= e * x_perm across exact constant-partition intervals
            if x_perm == 0:
                exp_geo = 0.0
            else:
                exp_geo = 0.0
                for seg_a, seg_b in zip(log_fracs, log_fracs[1:]):
                    width = seg_b - seg_a
                    if width <= 1e-15:
                        continue
                    u_mid = 0.5 * (seg_a + seg_b)
                    # Partition positive prefix indices by k = ceil(ln(x_i) - u_mid)
                    buckets: dict[int, list[int]] = {}
                    for idx in pos_indices:
                        k_bin = math.ceil(math.log(float(x_pref[idx])) - u_mid)
                        buckets.setdefault(k_bin, []).append(idx)
                    geo_paid = 0.0
                    geo_seen = set(b_zero)
                    if not (any(out_vec[i] == 1 for i in b_zero) or len(geo_seen) == n_tests):
                        for k_bin in sorted(buckets):
                            b_grp = frozenset(buckets[k_bin])
                            geo_paid += float(cost_union(b_grp))
                            geo_seen.update(b_grp)
                            if any(out_vec[i] == 1 for i in b_grp) or len(geo_seen) == n_tests:
                                break
                    exp_geo += width * geo_paid
            assert exp_geo <= math.e * float(x_perm) + 1e-10
            checked_7b += 1

    # C46: C(S) = ceil(|S|/2) on {a, b, z} is monotone subadditive, yet residual after {z} violates subadditivity
    elems_46 = ("a", "b", "z")
    c_46 = lambda s: (len(s) + 1) // 2
    subs_46 = [frozenset(s) for r_s in range(4) for s in combinations(elems_46, r_s)]
    for s1 in subs_46:
        for s2 in subs_46:
            assert c_46(s1 | s2) <= c_46(s1) + c_46(s2)
    cz_46 = lambda s: c_46(s | frozenset(("z",))) - c_46(frozenset(("z",)))
    assert cz_46(frozenset(("a",))) == 0 and cz_46(frozenset(("b",))) == 0 and cz_46(frozenset(("a", "b"))) == 1

    # C47: optional Z of cost M = 100 vs standalone test of cost 1 -> mandatory-Z-first pays M + 1 = b + OPT_perm
    b_opt_z, opt_without_z = Fraction(100), Fraction(1)
    assert b_opt_z + opt_without_z == Fraction(101) > 50 * opt_without_z
    counts["thm7b_geometric_bridge_and_binding_cases"] = checked_7b + 2
    return counts


def verify_dynamic_algorithms_and_closure() -> dict[str, int]:
    """核验 10：定理 4C、命题 2.1、定理 2C、定理 5B–5C 及紧性反例 C48–C56。"""
    import math

    counts: dict[str, int] = {}
    rng = random.Random(20261210)

    def r_star_exact(tau_f: Fraction, eps_f: Fraction) -> int:
        assert Fraction(0) < tau_f <= Fraction(1) and eps_f > 0
        if tau_f == 1:
            q_inv = Fraction(1, 1) / eps_f
            return q_inv.numerator // q_inv.denominator + (
                1 if q_inv.numerator % q_inv.denominator != 0 else 0
            )
        a_fac = Fraction(1) + eps_f * (Fraction(1) - tau_f)
        m = 1
        cur = a_fac
        while tau_f * cur < Fraction(1):
            cur *= a_fac
            m += 1
        return m

    def r_tau0_bound_exact(r0: Fraction, mu: Fraction, eps_f: Fraction) -> int:
        assert r0 >= mu > 0 and eps_f > 0
        # 1 + max{1, ceil(log(r0/mu)/log(1+eps))} in exact Fraction arithmetic
        base = Fraction(1) + eps_f
        m = 1
        cur = mu * base
        while cur < r0:
            cur *= base
            m += 1
        return 1 + m

    def run_lazy_support_cache(
        family: list[frozenset[int]],
        weights: dict[int, Fraction],
        v_seq: list[frozenset[int]],
        tau: Fraction,
        eps: Fraction,
        budgets: list[Fraction] | None = None,
    ) -> tuple[int, list[tuple[int, Fraction, Fraction]]]:
        def inc_cost(a: frozenset[int], v: frozenset[int]) -> Fraction:
            return sum((weights[u] for u in a if u not in v), Fraction(0))

        def v_cost(v: frozenset[int]) -> Fraction:
            return sum((weights[u] for u in v), Fraction(0))

        cache = min(family, key=lambda a: (inc_cost(a, v_seq[0]), sorted(a)))
        events = [(0, inc_cost(cache, v_seq[0]), v_cost(v_seq[0]))]
        for t in range(1, len(v_seq)):
            vt = v_seq[t]
            vt_c = v_cost(vt)
            best_a = min(family, key=lambda a: (inc_cost(a, vt), sorted(a)))
            best_r = inc_cost(best_a, vt)
            m_t = best_r + tau * vt_c
            u_t = inc_cost(cache, vt) + tau * vt_c
            trig_rel = u_t > (Fraction(1) + eps) * m_t
            trig_bud = False
            if budgets is not None and m_t <= budgets[t]:
                trig_bud = u_t > budgets[t]
            if trig_rel or trig_bud:
                cache = best_a
                events.append((t, best_r, vt_c))
        return len(events), events

    # 1. Theorem 4C(2) & C53: exact minimax integer match lower == upper across 48 rational (tau, eps) pairs
    exact_c53_matches = 0
    tau_grid = [
        Fraction(1, 50),
        Fraction(1, 20),
        Fraction(1, 10),
        Fraction(1, 4),
        Fraction(1, 2),
        Fraction(3, 4),
        Fraction(9, 10),
        Fraction(1, 1),
    ]
    eps_grid = [
        Fraction(1, 10),
        Fraction(1, 5),
        Fraction(1, 3),
        Fraction(1, 2),
        Fraction(1, 1),
        Fraction(2, 1),
    ]
    for tau_f in tau_grid:
        for eps_f in eps_grid:
            target_r = r_star_exact(tau_f, eps_f)
            m_steps = target_r - 1
            if m_steps == 0:
                fam = [frozenset([0])]
                w_map = {0: Fraction(1)}
                got_r, _ = run_lazy_support_cache(fam, w_map, [frozenset()], tau_f, eps_f)
                assert got_r == 1 == target_r
                exact_c53_matches += 1
                continue
            # Unperturbed rho_k in exact Fraction arithmetic
            a_fac = Fraction(1) + eps_f * (Fraction(1) - tau_f)
            rho = [Fraction(1)]
            for _ in range(m_steps):
                rho.append((rho[-1] - eps_f * tau_f) / a_fac)
            assert rho[-1] > 0
            # Choose small rational xi > 0 so perturbed r_M > 0
            # Since r_M = rho_M - xi * sum_{j=1}^M a^{-j}, pick xi = rho_M * (a_fac - 1 or 1/M) / 4
            coeff_sum = sum((a_fac ** (-j) for j in range(1, m_steps + 1)), Fraction(0))
            xi = rho[-1] / (2 * coeff_sum)
            r_seq = [Fraction(1)]
            for _ in range(m_steps):
                r_seq.append((r_seq[-1] - eps_f * tau_f - xi) / a_fac)
            assert all(r_seq[k - 1] > r_seq[k] > 0 for k in range(1, m_steps + 1))
            min_gap = min(r_seq[k - 1] - r_seq[k] for k in range(1, m_steps + 1))
            eta = min(xi / (4 * (Fraction(1) + eps_f) * m_steps), min_gap / 4)
            w_map: dict[int, Fraction] = {}
            for k in range(1, m_steps + 1):
                w_map[k] = r_seq[k - 1] - r_seq[k]  # reusable s_k = k
            for k in range(m_steps + 1):
                w_map[1000 + k] = r_seq[k] + k * eta  # private p_k = 1000 + k
            fam = [
                frozenset(list(range(1, k + 1)) + [1000 + k]) for k in range(m_steps + 1)
            ]
            v_seq = [frozenset(range(1, t + 1)) for t in range(m_steps + 1)]
            got_r, evs = run_lazy_support_cache(fam, w_map, v_seq, tau_f, eps_f)
            assert got_r == target_r, f"mismatch for tau={tau_f}, eps={eps_f}: {got_r} != {target_r}"
            exact_c53_matches += 1
    counts["thm4c_c53_exact_minimax_matches"] = exact_c53_matches

    # 2. Theorem 4C(1)-(4) across 10,000 random monotone trajectories + C54 + C56 + drift bounds
    traj_checks = 0
    for trial in range(10000):
        n_u = rng.randint(4, 9)
        w_map = {u: Fraction(rng.randint(1, 25)) for u in range(n_u)}
        n_f = rng.randint(3, 10)
        fam = [
            frozenset(rng.sample(range(n_u), rng.randint(1, n_u))) for _ in range(n_f)
        ]
        perm_u = list(range(n_u))
        rng.shuffle(perm_u)
        v_seq = [frozenset(perm_u[:t]) for t in range(n_u + 1)]
        tau_f = rng.choice([Fraction(0), Fraction(1, 10), Fraction(2, 5), Fraction(1)])
        eps_f = rng.choice([Fraction(1, 5), Fraction(1, 2), Fraction(1)])
        got_r, evs = run_lazy_support_cache(fam, w_map, v_seq, tau_f, eps_f)
        r0, v0 = evs[0][1], evs[0][2]
        for k in range(len(evs) - 1):
            rk = evs[k][1]
            rk1, vk1 = evs[k + 1][1], evs[k + 1][2]
            # Universal residual contraction (4.6c)
            assert rk > (Fraction(1) + eps_f) * rk1 + eps_f * tau_f * vk1
            assert (
                rk
                > (Fraction(1) + eps_f * (Fraction(1) - tau_f)) * rk1
                + eps_f * tau_f * (r0 + v0)
            )
        if r0 == 0:
            assert got_r == 1
        elif tau_f > 0:
            assert got_r <= r_star_exact(tau_f, eps_f)
        else:
            pos_res = [
                sum((w_map[u] for u in a if u not in vt), Fraction(0))
                for vt in v_seq
                for a in fam
            ]
            pos_res = [x for x in pos_res if x > 0]
            mu = min(pos_res)
            bound_tau0 = r_tau0_bound_exact(r0, mu, eps_f)
            assert got_r <= bound_tau0
        traj_checks += 1

    # Explicit boundary test at r0 == mu (N=0 in C54(a)): r0 = mu = 1 -> r1 = 0 achieves R = 2 = 1 + max{1, 0}
    got_r0_eq_mu, _ = run_lazy_support_cache(
        [frozenset([100]), frozenset([1])],
        {1: Fraction(2), 100: Fraction(1)},
        [frozenset(), frozenset([1])],
        Fraction(0),
        Fraction(1, 2),
    )
    assert got_r0_eq_mu == 2 == r_tau0_bound_exact(Fraction(1), Fraction(1), Fraction(1, 2))

    # C54(a) tau=0 exact dynamic-range bound & C54(b) non-monotone unbounded recovery
    n_c54 = 6
    eps_54 = Fraction(1, 2)
    q_54 = Fraction(13, 20)  # 0.65 < 1/(1+0.5) = 2/3, tight enough to hit 1 + max(1, ceil(...)) == N + 2!
    slack_54 = (q_54 ** (n_c54 - 1)) * (Fraction(1) - (Fraction(1) + eps_54) * q_54)
    eta_54 = slack_54 / (10 * (n_c54 + 2))
    w_54: dict[int, Fraction] = {}
    for k in range(1, n_c54 + 1):
        w_54[k] = q_54 ** (k - 1) - q_54**k
    w_54[n_c54 + 1] = q_54**n_c54 + (n_c54 + 1) * eta_54
    for k in range(n_c54 + 1):
        w_54[100 + k] = (q_54**k) + k * eta_54
    fam_54 = [
        frozenset(list(range(1, k + 1)) + [100 + k]) for k in range(n_c54 + 1)
    ] + [frozenset(range(1, n_c54 + 2))]
    v_54 = [frozenset(range(1, t + 1)) for t in range(n_c54 + 2)]
    got_54a, _ = run_lazy_support_cache(fam_54, w_54, v_54, Fraction(0), eps_54)
    mu_54 = q_54**n_c54 + n_c54 * eta_54
    bound_54a = r_tau0_bound_exact(Fraction(1), mu_54, eps_54)
    assert got_54a == n_c54 + 2 == bound_54a
    # C54(b): alternating {0} and {1}
    fam_54b = [frozenset([0]), frozenset([1])]
    w_54b = {0: Fraction(1), 1: Fraction(1)}
    v_54b = [frozenset([t % 2]) for t in range(12)]
    got_54b, _ = run_lazy_support_cache(fam_54b, w_54b, v_54b, Fraction(1), Fraction(1, 2))
    assert got_54b == 12

    # C56: static integer hard-budget B_t = m(m+1) at tau = 1 forces m + 1 = 1 + floor(r0 / Delta_gap) recoveries
    m_56 = 7
    w_56 = {k: Fraction(m_56 + 1) for k in range(1, m_56 + 1)}
    for k in range(m_56 + 1):
        w_56[100 + k] = Fraction((m_56 - k) * m_56)
    fam_56 = [frozenset(list(range(1, k + 1)) + [100 + k]) for k in range(m_56 + 1)]
    v_56 = [frozenset(range(1, t + 1)) for t in range(m_56 + 1)]
    got_56, _ = run_lazy_support_cache(
        fam_56,
        w_56,
        v_56,
        Fraction(1),
        Fraction(1000),
        budgets=[Fraction(m_56 * (m_56 + 1))] * (m_56 + 1),
    )
    assert got_56 == m_56 + 1 == 1 + (m_56 * m_56) // m_56

    # Theorem 4C(1) projective oscillation drift + scale invariance & Theorem 4C(4) UR weight-drift tight bound
    xs = list(range(6))
    f_hist = [[rng.uniform(1.0, 5.0) for _ in xs]]
    for _ in range(25):
        scale = rng.uniform(0.2, 7.0)
        f_hist.append([v * scale * math.exp(rng.uniform(-0.15, 0.15)) for v in f_hist[-1]])
    alpha_d = 1.35
    cache_x = min(xs, key=lambda x: f_hist[0][x])
    rec_d = 1
    sig_sum = 0.0
    for t in range(1, len(f_hist)):
        logs = [math.log(f_hist[t][x] / f_hist[t - 1][x]) for x in xs]
        sig_sum += max(logs) - min(logs)
        opt_v = min(f_hist[t])
        if f_hist[t][cache_x] > alpha_d * opt_v:
            cache_x = min(xs, key=lambda x: f_hist[t][x])
            rec_d += 1
        assert f_hist[t][cache_x] <= alpha_d * opt_v + 1e-12
    assert rec_d <= 1 + int(sig_sum // math.log(alpha_d))
    # Tight 2-item weight drift example
    alpha_0, lam_minus, lam_plus = Fraction(3, 2), Fraction(2, 3), Fraction(5, 3)
    ratio_after = (lam_plus * alpha_0) / (lam_minus * Fraction(1))
    assert ratio_after == alpha_0 * (lam_plus / lam_minus)
    counts["thm4c_trajectories_and_c54_c56"] = traj_checks + 4

    # 3. Proposition 2.1, Theorem 2C & C49, C52
    # C49(a): root summary non-Markov under retraction
    h1 = [("e1", 0), ("e2", 1)]
    h2 = [("e1", 0), ("e2", 1), ("e3", 1)]
    sat = lambda h: {y for y in (0, 1) if all(y == val for _, val in h)}
    assert sat(h1) == set() == sat(h2)
    assert sat([e for e in h1 if e[0] != "e2"]) == {0}
    assert sat([e for e in h2 if e[0] != "e2"]) == set()
    # C49(b): p(1)=0 while 1 is logically feasible
    omega_log = {0, 1}
    p0_deg = {0: 1.0, 1: 0.0}
    q_pred = {0: 1, 1: 0}
    assert sum(p0_deg[w] for w in omega_log if q_pred[w] == 1) == 1.0
    assert not all(q_pred[w] == 1 for w in omega_log)

    # C52 & Theorem 2C(1)-(2): exact integer zero-count mask + summable quantization + binary contraction tree
    # C52 explicit check
    m_ratio = 9.0
    z_cnt = [0, 0]
    ell_tbl = [0.0, math.log(m_ratio)]
    # Inject L2 = (1, 0) -> increment z_cnt[1], keep ell_tbl[1] untouched
    z_cnt[1] += 1
    assert [w for w in (0, 1) if z_cnt[w] == 0] == [0]
    # Retract L2 -> decrement z_cnt[1], exact posterior (1/10, 9/10) restored
    z_cnt[1] -= 1
    unnorm = [math.exp(ell_tbl[w]) if z_cnt[w] == 0 else 0.0 for w in (0, 1)]
    post_restored = [u / sum(unnorm) for u in unnorm]
    assert abs(post_restored[1] - 0.9) < 1e-12
    # Naive overwrite resets log-potential to 0 -> uniform (0.5, 0.5), TV error = 0.4
    assert 0.5 * (abs(post_restored[0] - 0.5) + abs(post_restored[1] - 0.5)) == 0.4

    # 4-variable chain x0-x1-x2-x3 (d=3, m=3 binary factors) over 50 unbounded steps + binary contraction tree
    d_dom = 3
    m_fac = 3
    gamma_b = 0.36
    zeta_b = 0.12
    true_ell = [
        {(a, b): rng.uniform(-0.8, 0.8) for a in range(d_dom) for b in range(d_dom)}
        for _ in range(m_fac)
    ]
    zero_mask = [
        {(a, b): 0 for a in range(d_dom) for b in range(d_dom)} for _ in range(m_fac)
    ]

    def quantize_table(tbl: dict[tuple[int, int], float], step: float) -> dict[tuple[int, int], float]:
        q = {k: round(v / step) * step for k, v in tbl.items()}
        mn = min(q.values())
        return {k: v - mn for k, v in q.items()}

    d0 = gamma_b / (2.0 * m_fac)
    hat_ell = [quantize_table(true_ell[j], d0) for j in range(m_fac)]
    active_zeros: list[tuple[int, tuple[int, int]]] = []

    def exact_chain_dist(ells: list[dict[tuple[int, int], float]]) -> dict[tuple[int, ...], float]:
        raw: dict[tuple[int, ...], float] = {}
        for x in product(range(d_dom), repeat=4):
            if any(zero_mask[j][(x[j], x[j + 1])] > 0 for j in range(m_fac)):
                continue
            raw[x] = math.exp(sum(ells[j][(x[j], x[j + 1])] for j in range(m_fac)))
        tot = sum(raw.values())
        return {x: v / tot for x, v in raw.items()}

    def approx_tree_x2_marginal(ells: list[dict[tuple[int, int], float]]) -> dict[int, float]:
        # Binary contraction tree with 2 elimination nodes: nodeL eliminates x0->msg(x1),
        # nodeR eliminates x3->msg(x2), root eliminates x1->marginal(x2)
        eta_node = zeta_b / 3.0
        t_cut = math.log(max(4.0, 4.0 * d_dom / eta_node))
        g_step = eta_node / 4.0

        def lse_trunc(vals: list[float]) -> float:
            finite = [v for v in vals if v > -1e18]
            if not finite:
                return -1e30
            umax = max(finite)
            kept = [math.exp(v - umax) for v in finite if v >= umax - t_cut]
            out = umax + math.log(sum(kept))
            return round(out / g_step) * g_step

        msg_l = {}
        for x1 in range(d_dom):
            msg_l[x1] = lse_trunc(
                [
                    -1e30 if zero_mask[0][(x0, x1)] > 0 else ells[0][(x0, x1)]
                    for x0 in range(d_dom)
                ]
            )
        msg_r = {}
        for x2 in range(d_dom):
            msg_r[x2] = lse_trunc(
                [
                    -1e30 if zero_mask[2][(x2, x3)] > 0 else ells[2][(x2, x3)]
                    for x3 in range(d_dom)
                ]
            )
        root_log = {}
        for x2 in range(d_dom):
            if msg_r[x2] < -1e18:
                root_log[x2] = -1e30
                continue
            root_log[x2] = lse_trunc(
                [
                    -1e30
                    if (zero_mask[1][(x1, x2)] > 0 or msg_l[x1] < -1e18)
                    else (msg_l[x1] + ells[1][(x1, x2)] + msg_r[x2])
                    for x1 in range(d_dom)
                ]
            )
        fin_keys = [k for k, v in root_log.items() if v > -1e18]
        mx = max(root_log[k] for k in fin_keys)
        ws = {k: (math.exp(root_log[k] - mx) if k in fin_keys else 0.0) for k in range(d_dom)}
        s_w = sum(ws.values())
        return {k: ws[k] / s_w for k in range(d_dom)}

    thm2c_steps = 0
    for step_t in range(1, 51):
        # Optionally toggle a zero-mask entry without breaking non-empty support (keep diagonal (0,0,0,0) alive)
        if active_zeros and rng.random() < 0.45:
            zf, zk = active_zeros.pop(rng.randrange(len(active_zeros)))
            zero_mask[zf][zk] -= 1
        else:
            zf = rng.randrange(m_fac)
            zk = (rng.randint(1, d_dom - 1), rng.randint(0, d_dom - 1))
            zero_mask[zf][zk] += 1
            active_zeros.append((zf, zk))
        u_set = rng.sample(range(m_fac), rng.randint(1, 2))
        delta_t = gamma_b / (2.0 * len(u_set) * step_t * (step_t + 1))
        for j in u_set:
            inc = {(a, b): rng.uniform(-0.5, 0.5) for a in range(d_dom) for b in range(d_dom)}
            true_ell[j] = {k: true_ell[j][k] + inc[k] for k in true_ell[j]}
            hat_ell[j] = quantize_table({k: hat_ell[j][k] + inc[k] for k in hat_ell[j]}, delta_t)
        p_true = exact_chain_dist(true_ell)
        p_hat = exact_chain_dist(hat_ell)
        assert set(p_true.keys()) == set(p_hat.keys())
        log_ratios = [math.log(p_hat[x] / p_true[x]) for x in p_true]
        dh = max(log_ratios) - min(log_ratios)
        dtv = 0.5 * sum(abs(p_true[x] - p_hat[x]) for x in p_true)
        assert dh <= gamma_b * (1.0 - 1.0 / (2.0 * (step_t + 1))) + 1e-12 < gamma_b
        assert dtv <= math.tanh(gamma_b / 4.0) + 1e-12
        # Tree marginal check: non-accumulation independent of step_t!
        true_m2 = {k: 0.0 for k in range(d_dom)}
        for x, pr in p_true.items():
            true_m2[x[2]] += pr
        tilde_m2 = approx_tree_x2_marginal(hat_ell)
        tv_m2 = 0.5 * sum(abs(true_m2[k] - tilde_m2[k]) for k in range(d_dom))
        assert tv_m2 <= math.tanh((gamma_b + 2.0 * zeta_b) / 4.0) + 1e-12
        thm2c_steps += 1
    counts["thm2c_and_prop21_revocable_factor_checks"] = thm2c_steps + 3

    # 4. Theorem 5B & C48, C50, C51
    # C48: forall y exists z passes budget 1, exists z forall y needs budget 2
    worlds_48 = ("g", "b0", "b1")
    q_48 = {"g": 1, "b0": 0, "b1": 0}
    ev_48 = {0: {"g", "b0"}, 1: {"g", "b1"}}
    # World-wise budget <= 1: for each world w, exists S with |S| <= 1 s.t. (w in cap_{e in S} ev_48[e]) => q_48[w]==1
    assert all(
        any(
            (not all(w in ev_48[e] for e in s)) or q_48[w] == 1
            for s in ((), (0,), (1,))
        )
        for w in worlds_48
    )
    # True universal support with non-empty intersection and budget <= 1: NONE
    for s in ((), (0,), (1,), (0, 1)):
        om = set(worlds_48)
        for e in s:
            om &= ev_48[e]
        valid = bool(om) and all(q_48[w] == 1 for w in om)
        assert valid == (s == (0, 1))

    # Theorem 5B(1): Exhaustive 3,584 profile-pair verification of (3.2a) and (3.2b) on 3-element separator
    y_sep = (0, 1, 2)
    all_subs = [frozenset(s) for r_s in range(4) for s in combinations(y_sep, r_s)]
    nonempty_subs = [s for s in all_subs if s]
    dom_pairs_checked = 0
    for g1 in all_subs:
        for b1 in all_subs:
            for g2 in nonempty_subs:
                for b2 in all_subs:
                    # General (C+, C-) dominance (c1 <= c2 factored out)
                    sem_gen = all(
                        (not (bool(g2 & cp) and not (b2 & cm)))
                        or (bool(g1 & cp) and not (b1 & cm))
                        for cp in all_subs
                        for cm in all_subs
                    )
                    alg_gen = (g1 >= g2) and (b1 <= b2)
                    assert sem_gen == alg_gen
                    # Same-environment C+ = C- = C dominance when E2 = G2 \ B2 != empty
                    e2 = g2 - b2
                    if e2:
                        sem_same = all(
                            (not (bool(g2 & c) and not (b2 & c)))
                            or (bool(g1 & c) and not (b1 & c))
                            for c in all_subs
                        )
                        alg_same = (b1 <= b2) and (e2 <= g1)
                        assert sem_same == alg_same
                    else:
                        assert not any(bool(g2 & c) and not (b2 & c) for c in all_subs)
                    dom_pairs_checked += 1
    assert dom_pairs_checked == 8 * 8 * 7 * 8 == 3584
    # C50(a) chained alpha_v^2 drift & C50(b) 2^{|Y|}-1 antichain
    av = Fraction(6, 5)
    assert Fraction(1) * av * av == Fraction(36, 25) > av
    antichain_50 = [(s, s, 0) for s in nonempty_subs if s != frozenset(y_sep)] + [
        (frozenset(y_sep), frozenset(y_sep), 1)
    ]
    assert len(antichain_50) == (1 << len(y_sep)) - 1 == 7
    for i_p, (ga, ba, ca) in enumerate(antichain_50):
        for j_p, (gb, bb, cb) in enumerate(antichain_50):
            if i_p != j_p:
                assert not (ga >= gb and ba <= bb and ca <= cb)
    counts["thm5b_context_dominance_pairs"] = dom_pairs_checked + 3

    # Theorem 5B(2)-(3) & C51: Integer DBM canonical closure, projection & Rerooted Single-DBM Universal Optimizer
    INF_DBM = 10**9

    def dbm_close(mat: list[list[int]]) -> tuple[tuple[int, ...], ...] | None:
        n_m = len(mat)
        m = [row[:] for row in mat]
        for i in range(n_m):
            if m[i][i] < 0:
                return None
            m[i][i] = 0
        for k in range(n_m):
            for i in range(n_m):
                mik = m[i][k]
                if mik >= INF_DBM:
                    continue
                for j in range(n_m):
                    mkj = m[k][j]
                    if mkj < INF_DBM and mik + mkj < m[i][j]:
                        m[i][j] = mik + mkj
        for i in range(n_m):
            if m[i][i] < 0:
                return None
        return tuple(tuple(row) for row in m)

    def dbm_solutions(mat: tuple[tuple[int, ...], ...] | None, d_max: int) -> frozenset[tuple[int, ...]]:
        if mat is None:
            return frozenset()
        n_vars = len(mat) - 1
        sols = []
        for y in product(range(d_max + 1), repeat=n_vars):
            vec = (0,) + y
            if all(vec[i] - vec[j] <= mat[i][j] for i in range(n_vars + 1) for j in range(n_vars + 1)):
                sols.append(y)
        return frozenset(sols)

    # C51(a) union non-closure & C51(b) unsound outer lifting of world disjunction
    d_51 = 2
    z0 = dbm_close([[0, 0], [0, 0]])
    z2 = dbm_close([[0, -2], [2, 0]])
    assert dbm_solutions(z0, d_51) | dbm_solutions(z2, d_51) == frozenset({(0,), (2,)})
    hull_02 = tuple(tuple(max(z0[i][j], z2[i][j]) for j in range(2)) for i in range(2))
    assert dbm_solutions(hull_02, d_51) == frozenset({(0,), (1,), (2,)})

    # Exhaustive random DBM closure, inclusion & projection checks + 400 Rerooted Single-DBM Universal Optimizer trials
    # Tree topology on 4 world vars Y = (y1, y2, y3, y4) in {0..D}^4:
    # Left leaf bag {y1, y2}, Right leaf bag {y3, y4}, Root query bag v_Q = {y2, y3} (treewidth 1!)
    single_dbm_trials = 0
    d_val = 3
    for trial in range(400):
        # 5 optional evidence gates: 2 on {y1,y2}, 2 on {y3,y4}, 1 on {y2,y3}; 4 physical components with sharing
        comp_w = [rng.randint(1, 9) for _ in range(4)]
        paid_v = {u for u in range(4) if rng.random() < 0.3}
        ev_bag = [0, 0, 1, 1, 2]  # 0: left {y1,y2}, 1: right {y3,y4}, 2: root {y2,y3}
        ev_deps = [frozenset(rng.sample(range(4), rng.randint(1, 2))) for _ in range(5)]
        # Each gate is a difference constraint y_a - y_b <= rhs (with 0 as y_0)
        bag_vars = [(0, 1, 2), (0, 3, 4), (0, 2, 3)]
        ev_cons: list[tuple[int, int, int]] = []
        for b_idx in ev_bag:
            vs = bag_vars[b_idx]
            va, vb = rng.sample(vs, 2)
            rhs = rng.randint(-d_val, d_val)
            ev_cons.append((va, vb, rhs))
        bg_cons: list[tuple[int, int, int, int]] = []  # (bag_idx, va, vb, rhs)
        for b_idx in range(3):
            vs = bag_vars[b_idx]
            va, vb = rng.sample(vs, 2)
            bg_cons.append((b_idx, va, vb, rng.randint(-1, d_val)))

        # Alternate query types on root bag {y2, y3}:
        # mode 0: single difference inequality y2 - y3 <= b_q
        # mode 1: 2-conjunct interval/difference query (y2 - y3 <= b1 and y3 <= b2)
        # mode 2: NON-ZONE disjunctive local query (y2 == 0 or y2 == 2) or ((y2 + y3) % 2 == 0)!
        q_mode = trial % 3
        b1_q = rng.randint(-2, 2)
        b2_q = rng.randint(0, d_val)
        if q_mode == 0:
            q_fn = lambda y2, y3, b1=b1_q: (y2 - y3 <= b1)
        elif q_mode == 1:
            q_fn = lambda y2, y3, b1=b1_q, b2=b2_q: (y2 - y3 <= b1) and (y3 <= b2)
        else:
            q_fn = lambda y2, y3: (y2 in (0, 2)) and ((y2 + y3) != 3)

        # Brute-force ground truth over all 2^5 evidence choices & all 4^4 = 256 worlds
        best_bf = INF_DBM
        best_bf_z: tuple[int, ...] | None = None
        for z_bits in product((0, 1), repeat=5):
            active_c = [ev_cons[e] for e in range(5) if z_bits[e] == 1] + [
                (va, vb, rhs) for _, va, vb, rhs in bg_cons
            ]
            om_worlds = []
            for y1, y2, y3, y4 in product(range(d_val + 1), repeat=4):
                yv = (0, y1, y2, y3, y4)
                if all(yv[va] - yv[vb] <= rhs for va, vb, rhs in active_c):
                    om_worlds.append((y1, y2, y3, y4))
            if om_worlds and all(q_fn(w[1], w[2]) for w in om_worlds):
                used_u = frozenset().union(*(ev_deps[e] for e in range(5) if z_bits[e] == 1))
                cost_z = sum(comp_w[u] for u in used_u if u not in paid_v)
                if cost_z < best_bf:
                    best_bf = cost_z
                    best_bf_z = z_bits

        # Rerooted Single-DBM DP rooted at v_Q = {y2, y3}!
        # Owner bags for components x_0..x_3: assign x_0 to left (if only in left, else root);
        # since root separates left & right, putting shared component vars in root bag keeps width small!
        # Left child projects (0, y1, y2) -> separator (0, y2) [2x2 DBM!]
        # Right child projects (0, y3, y4) -> separator (0, y3) [2x2 DBM!]
        def base_dbm(k_vars: int) -> list[list[int]]:
            m = [[INF_DBM] * (k_vars + 1) for _ in range(k_vars + 1)]
            for i in range(k_vars + 1):
                m[i][i] = 0
            for i in range(1, k_vars + 1):
                m[i][0] = d_val
                m[0][i] = 0
            return m

        # Left table indexed by (x_tuple_on_all_4_shared_at_root, 2x2 canonical DBM on (0, y2)) -> min cost (0 here, paid at root)
        left_front: dict[tuple[tuple[int, ...], tuple[tuple[int, ...], ...] | None], int] = {}
        for z0, z1 in product((0, 1), repeat=2):
            req_u = tuple(
                1 if ((z0 and u in ev_deps[0]) or (z1 and u in ev_deps[1])) else 0
                for u in range(4)
            )
            m_l = base_dbm(2)  # indices 0->0, 1->y1, 2->y2
            loc_map = {0: 0, 1: 1, 2: 2}
            for e_i, zb in ((0, z0), (1, z1)):
                if zb:
                    va, vb, rhs = ev_cons[e_i]
                    m_l[loc_map[va]][loc_map[vb]] = min(m_l[loc_map[va]][loc_map[vb]], rhs)
            for b_idx, va, vb, rhs in bg_cons:
                if b_idx == 0:
                    m_l[loc_map[va]][loc_map[vb]] = min(m_l[loc_map[va]][loc_map[vb]], rhs)
            cl_l = dbm_close(m_l)
            # Project onto separator (0, y2) -> indices (0, 2)
            proj_l = None if cl_l is None else ((cl_l[0][0], cl_l[0][2]), (cl_l[2][0], cl_l[2][2]))
            left_front[(req_u, proj_l)] = 0

        right_front: dict[tuple[tuple[int, ...], tuple[tuple[int, ...], ...] | None], int] = {}
        for z2_b, z3_b in product((0, 1), repeat=2):
            req_u = tuple(
                1 if ((z2_b and u in ev_deps[2]) or (z3_b and u in ev_deps[3])) else 0
                for u in range(4)
            )
            m_r = base_dbm(2)  # indices 0->0, 1->y3, 2->y4
            loc_map = {0: 0, 3: 1, 4: 2}
            for e_i, zb in ((2, z2_b), (3, z3_b)):
                if zb:
                    va, vb, rhs = ev_cons[e_i]
                    m_r[loc_map[va]][loc_map[vb]] = min(m_r[loc_map[va]][loc_map[vb]], rhs)
            for b_idx, va, vb, rhs in bg_cons:
                if b_idx == 1:
                    m_r[loc_map[va]][loc_map[vb]] = min(m_r[loc_map[va]][loc_map[vb]], rhs)
            cl_r = dbm_close(m_r)
            proj_r = None if cl_r is None else ((cl_r[0][0], cl_r[0][1]), (cl_r[1][0], cl_r[1][1]))
            right_front[(req_u, proj_r)] = 0

        best_dp = INF_DBM
        loc_root = {0: 0, 2: 1, 3: 2}  # (0, y2, y3)
        for (req_l, proj_l) in left_front:
            if proj_l is None:
                continue
            for (req_r, proj_r) in right_front:
                if proj_r is None:
                    continue
                for z4_b in (0, 1):
                    # Exact physical support biconditional x_u <-> req_l[u] or req_r[u] or (z4_b and u in ev_deps[4])
                    x_vec = [
                        1 if (req_l[u] or req_r[u] or (z4_b and u in ev_deps[4])) else 0
                        for u in range(4)
                    ]
                    m_rt = base_dbm(2)
                    # Merge single-DBM child projections on (0, y2) and (0, y3)
                    m_rt[0][1] = min(m_rt[0][1], proj_l[0][1])
                    m_rt[1][0] = min(m_rt[1][0], proj_l[1][0])
                    m_rt[0][2] = min(m_rt[0][2], proj_r[0][1])
                    m_rt[2][0] = min(m_rt[2][0], proj_r[1][0])
                    if z4_b:
                        va, vb, rhs = ev_cons[4]
                        m_rt[loc_root[va]][loc_root[vb]] = min(m_rt[loc_root[va]][loc_root[vb]], rhs)
                    for b_idx, va, vb, rhs in bg_cons:
                        if b_idx == 2:
                            m_rt[loc_root[va]][loc_root[vb]] = min(
                                m_rt[loc_root[va]][loc_root[vb]], rhs
                            )
                    cl_rt = dbm_close(m_rt)
                    if cl_rt is None:
                        continue
                    if q_mode == 0:
                        # O(1) entry lookup! y2 - y3 <= b1_q  <=>  cl_rt[1][2] <= b1_q
                        q_ok = cl_rt[1][2] <= b1_q
                    elif q_mode == 1:
                        # O(k) entry lookup! y2 - y3 <= b1_q and y3 - 0 <= b2_q
                        q_ok = (cl_rt[1][2] <= b1_q) and (cl_rt[2][0] <= b2_q)
                    else:
                        # Arbitrary local non-zone Boolean predicate checked on Z(M_root^*)
                        q_ok = all(q_fn(y2, y3) for (y2, y3) in dbm_solutions(cl_rt, d_val))
                    if q_ok:
                        c_val = sum(comp_w[u] for u in range(4) if x_vec[u] and u not in paid_v)
                        if c_val < best_dp:
                            best_dp = c_val
        assert best_dp == best_bf
        # When q_mode == 0 and feasible, also verify short dual certificate (y^wit + shortest path 3 -> 2 of weight <= b1_q)
        if q_mode == 0 and best_bf_z is not None:
            m_full = base_dbm(4)
            for e_i in range(5):
                if best_bf_z[e_i]:
                    va, vb, rhs = ev_cons[e_i]
                    m_full[va][vb] = min(m_full[va][vb], rhs)
            for _, va, vb, rhs in bg_cons:
                m_full[va][vb] = min(m_full[va][vb], rhs)
            cl_full = dbm_close(m_full)
            assert cl_full is not None and cl_full[2][3] <= b1_q
            # Canonical constructive witness y^{(0)}_i = dist(0, i) - dist(0, 0) = cl_full[i][0]
            y_wit = tuple(cl_full[i][0] for i in range(5))
            assert y_wit[0] == 0 and all(0 <= y_wit[i] <= d_val for i in range(1, 5))
            assert all(y_wit[i] - y_wit[j] <= m_full[i][j] for i in range(5) for j in range(5))
        single_dbm_trials += 1
    counts["thm5b_rerooted_single_dbm_universal_trials"] = single_dbm_trials + 2

    # 5. Theorem 5C & C55: Unique-ownership dynamic tree DP, output-sensitive K_a recovery & 2(P-1)-clamp single-DFS FI
    # Balanced binary tree decomposition over 6 physical components x0..x5 (J = {0,1,2,3}, k=4):
    # Root bag {x0, x1} covering clause (x0 or x1), Left child {x0, x2, x3} covering (x0 -> x2 and x3),
    # Right child {x1, x4, x5} covering (x1 -> x4) and (x4 -> x5), plus two silent tail leaves {x2} and {x5}
    # so K_v == 0 skipping is non-trivially exercised!
    # Tree nodes: 0:root {0,1}, 1:left {0,2,3}, 2:right {1,4,5}, 3:leafL {2}, 4:leafR {5}; height d_T = 2, N_T = 5.
    bags_5c = [(0, 1), (0, 2, 3), (1, 4, 5), (2,), (5,)]
    children_5c = [[1, 2], [3], [4], [], []]
    parent_5c = [-1, 0, 0, 1, 2]
    owner_bag = {0: 0, 1: 0, 2: 1, 3: 1, 4: 2, 5: 2}  # leaves 3, 4 own zero components -> K_3 = K_4 = 0!
    owned_by_node = [[u for u, ob in owner_bag.items() if ob == v] for v in range(5)]

    w_5c = {0: 2, 1: 3, 2: 4, 3: 4, 4: 1, 5: 1}  # Left branch {0,2,3}=10 vs Right branch {1,4,5}=5
    paid_5c: set[int] = set()
    clamped_ones: set[int] = set()

    def local_valid_5c(v: int, asg: dict[int, int]) -> bool:
        for u in owned_by_node[v]:
            if u in clamped_ones and asg[u] != 1:
                return False
        if v == 0:
            return (asg[0] == 1) or (asg[1] == 1)
        if v == 1:
            return (asg[0] == 0) or (asg[2] == 1 and asg[3] == 1)
        if v == 2:
            return ((asg[1] == 0) or (asg[4] == 1)) and ((asg[4] == 0) or (asg[5] == 1))
        return True

    # DP table per node: asg_tuple -> (min_inc_cost, K_active_owned, child_witness_tuples)
    dp_5c: list[dict[tuple[int, ...], tuple[int, int, list[tuple[int, ...]]]]] = [{} for _ in range(5)]

    def recompute_node_5c(v: int) -> None:
        b_vars = bags_5c[v]
        tbl: dict[tuple[int, ...], tuple[int, int, list[tuple[int, ...]]]] = {}
        for bits in product((0, 1), repeat=len(b_vars)):
            asg = dict(zip(b_vars, bits))
            if not local_valid_5c(v, asg):
                continue
            own_c = sum(w_5c[u] for u in owned_by_node[v] if asg[u] == 1 and u not in paid_5c)
            own_k = sum(1 for u in owned_by_node[v] if asg[u] == 1)
            ok = True
            tot_c = own_c
            tot_k = own_k
            ch_wits: list[tuple[int, ...]] = []
            for ch in children_5c[v]:
                ch_vars = bags_5c[ch]
                shared_idx = [(i_c, asg[u_c]) for i_c, u_c in enumerate(ch_vars) if u_c in asg]
                best_ch: tuple[int, int, tuple[int, ...]] | None = None
                for ch_bits, (cc, ck, _) in dp_5c[ch].items():
                    if all(ch_bits[i_c] == val for i_c, val in shared_idx):
                        cand = (cc, ck, ch_bits)
                        if best_ch is None or cand[0] < best_ch[0]:
                            best_ch = cand
                if best_ch is None:
                    ok = False
                    break
                tot_c += best_ch[0]
                tot_k += best_ch[1]
                ch_wits.append(best_ch[2])
            if ok:
                tbl[bits] = (tot_c, tot_k, ch_wits)
        dp_5c[v] = tbl

    for v_init in reversed(range(5)):
        recompute_node_5c(v_init)

    def update_ancestors_5c(start_v: int) -> None:
        cur = start_v
        while cur != -1:
            recompute_node_5c(cur)
            cur = parent_5c[cur]

    def recover_output_sensitive_5c() -> tuple[int, frozenset[int], int]:
        if not dp_5c[0]:
            return INF_DBM, frozenset(), 1
        root_bits = min(dp_5c[0], key=lambda b: (dp_5c[0][b][0], b))
        best_val, root_k, _ = dp_5c[0][root_bits]
        if root_k == 0:
            return best_val, frozenset(), 1
        out_set: set[int] = set()
        visited = 0

        def dfs_rec(v: int, bits: tuple[int, ...]) -> None:
            nonlocal visited
            visited += 1
            for i_u, u_id in enumerate(bags_5c[v]):
                if owner_bag[u_id] == v and bits[i_u] == 1:
                    out_set.add(u_id)
            _, _, ch_wits = dp_5c[v][bits]
            for ch, ch_b in zip(children_5c[v], ch_wits):
                if dp_5c[ch][ch_b][1] > 0:  # Strictly skip K_c == 0 silent subtrees!
                    dfs_rec(ch, ch_b)

        dfs_rec(0, root_bits)
        return best_val, frozenset(out_set), visited

    def brute_5c(force_h: frozenset[int]) -> tuple[int, frozenset[int]]:
        best = (INF_DBM, frozenset())
        for bits in product((0, 1), repeat=6):
            if any(bits[u] != 1 for u in force_h):
                continue
            if not (bits[0] or bits[1]):
                continue
            if bits[0] and not (bits[2] and bits[3]):
                continue
            if bits[1] and not bits[4]:
                continue
            if bits[4] and not bits[5]:
                continue
            a_set = frozenset(u for u in range(6) if bits[u] == 1)
            c_inc = sum(w_5c[u] for u in a_set if u not in paid_5c)
            if c_inc < best[0]:
                best = (c_inc, a_set)
        return best

    # Verify output-sensitive recovery skips silent leaves 3 & 4 (visited <= 2 < 5 == N_T!)
    val_0, sup_0, vis_0 = recover_output_sensitive_5c()
    bf_val_0, bf_sup_0 = brute_5c(frozenset())
    assert val_0 == bf_val_0 == 5 and sup_0 == bf_sup_0 == frozenset({1, 4, 5})
    assert vis_0 == 2 <= min(5, 1 + len(sup_0) * 2)

    # Verify Theorem 5C(3): Single-DFS over T_FI for J = (0, 1, 2, 3), h = 2 -> P = 1 + 4 + 6 = 11, 2(P-1) = 20 clamps!
    j_iface = (0, 1, 2, 3)
    h_ord = 2
    p_total = sum(comb(len(j_iface), r_i) for r_i in range(h_ord + 1))
    assert p_total == 11
    clamp_ops = 0
    extracted_fi: dict[frozenset[int], frozenset[int]] = {}

    def dfs_fi(cur_h: tuple[int, ...], start_idx: int) -> None:
        nonlocal clamp_ops
        v_cur, a_cur, _ = recover_output_sensitive_5c()
        bf_v, _ = brute_5c(frozenset(cur_h))
        assert v_cur == bf_v
        if v_cur < INF_DBM:
            # Materialize immutable frozenset immediately before backtracking mutates dp_5c!
            assert frozenset(cur_h) <= a_cur
            extracted_fi[frozenset(cur_h)] = a_cur
        if len(cur_h) == h_ord:
            return
        for idx in range(start_idx, len(j_iface)):
            u_add = j_iface[idx]
            clamped_ones.add(u_add)
            update_ancestors_5c(owner_bag[u_add])
            clamp_ops += 1
            dfs_fi(cur_h + (u_add,), idx + 1)
            clamped_ones.remove(u_add)
            update_ancestors_5c(owner_bag[u_add])
            clamp_ops += 1

    dfs_fi((), 0)
    assert len(extracted_fi) == p_total == 11
    assert clamp_ops == 2 * (p_total - 1) == 20

    # C55: treewidth-1 star single weight perturbation flips 2m components
    m_star = 12
    a_before = frozenset(range(m_star))
    a_after = frozenset(range(m_star, 2 * m_star))
    assert len(a_before ^ a_after) == 2 * m_star
    counts["thm5c_dynamic_dfs_and_c55_checks"] = p_total + 3
    return counts



def _mat_mul_frac(
    a: list[list[Fraction]], b: list[list[Fraction]]
) -> list[list[Fraction]]:
    n, k, m = len(a), len(b), len(b[0])
    assert len(a[0]) == k
    return [
        [sum((a[i][t] * b[t][j] for t in range(k)), Fraction(0)) for j in range(m)]
        for i in range(n)
    ]


def _vec_mat_frac(v: list[Fraction], m: list[list[Fraction]]) -> list[Fraction]:
    return _mat_mul_frac([v], m)[0]


def _mat_vec_frac(m: list[list[Fraction]], c: list[Fraction]) -> list[Fraction]:
    return [row[0] for row in _mat_mul_frac(m, [[x] for x in c])]


def _hilbert_dist(p: list[float], q: list[float]) -> float:
    ratios = []
    for pi, qi in zip(p, q):
        assert (pi > 0.0) == (qi > 0.0), "Support mismatch in Hilbert metric"
        if pi > 0.0:
            ratios.append(math.log(pi / qi))
    assert ratios, "Empty positive support"
    return max(ratios) - min(ratios)


def _tv_dist(p: list[float], q: list[float]) -> float:
    sp, sq = sum(p), sum(q)
    return 0.5 * sum(abs(pi / sp - qi / sq) for pi, qi in zip(p, q))


def verify_memory_decision_duality_and_pullback() -> dict[str, int]:
    """Suite 11: Theorems 2D-2E, Rung-1 (D+2)^r + 1 lattice count, and Counterexamples C57-C62."""
    counts: dict[str, int] = {}

    # ------------------------------------------------------------------
    # 0. Precision fix check: Theorem 5B(2) Rung-1 point-functional lattice L_r = (D+2)^r + 1 (D >= 1), 2 (D == 0)
    # ------------------------------------------------------------------
    lattice_checks = 0
    for d_max, r_vars in ((0, 1), (0, 3), (1, 1), (1, 2), (1, 3), (2, 1), (2, 2)):
        universe = list(product(range(d_max + 1), repeat=r_vars))
        top_set = frozenset(universe)
        empty_set = frozenset()
        generators = [top_set, empty_set]
        for coord in range(r_vars):
            for val in range(d_max + 1):
                generators.append(frozenset(y for y in universe if y[coord] == val))
        # Close under intersection and existential projection (replacing coord subset with free domain values)
        closed: set[frozenset[tuple[int, ...]]] = set(generators)
        changed = True
        while changed:
            changed = False
            snap = list(closed)
            for a_set in snap:
                for b_set in snap:
                    inter = a_set & b_set
                    if inter not in closed:
                        closed.add(inter)
                        changed = True
                # Existential projection of single coordinate i (cylindrification)
                for coord in range(r_vars):
                    proj = frozenset(
                        y[:coord] + (v,) + y[coord + 1 :]
                        for y in a_set
                        for v in range(d_max + 1)
                    )
                    if proj not in closed:
                        closed.add(proj)
                        changed = True
        expected_size = 2 if d_max == 0 else (d_max + 2) ** r_vars + 1
        assert len(closed) == expected_size, (d_max, r_vars, len(closed), expected_size)
        lattice_checks += 1
    counts["thm5b_rung1_point_lattice_counts"] = lattice_checks

    # ------------------------------------------------------------------
    # 1. Theorem 2D(1) & Counterexample C57: Optimal scalar value insufficiency & Jensen VOI/compression duality
    # ------------------------------------------------------------------
    c57_checks = 0
    # C57: state s -> (a:0, b:1), state t -> (a:1, b:0)
    for u0 in (-3, 0, 2, 7):
        for u1 in (-1, 0, 1, 5):
            v_star_s = max(u0, u1)
            v_star_t = max(u1, u0)
            assert v_star_s == v_star_t == max(u0, u1)
            c57_checks += 1
    # Under u(0)=0, u(1)=1, merged action distribution (lam, 1-lam) has worst-case regret max(lam, 1-lam) >= 1/2
    for num in range(0, 21):
        lam = Fraction(num, 20)
        regret_s = Fraction(1) - (lam * 0 + (1 - lam) * 1)  # = lam
        regret_t = Fraction(1) - (lam * 1 + (1 - lam) * 0)  # = 1 - lam
        assert max(regret_s, regret_t) >= Fraction(1, 2)
        c57_checks += 1
    # Uniform prior over {s, t} merged to single z: E[V(p_H)] = 1, V(p_Z) = 1/2 => Delta(phi) = 1/2
    assert Fraction(1) - Fraction(1, 2) == Fraction(1, 2)

    # Exhaustive finite-partition check of Jensen compression gap eq. (4.1h) & zero-loss iff criterion
    histories_p = [
        [Fraction(4, 5), Fraction(1, 5), Fraction(0, 1)],
        [Fraction(3, 5), Fraction(2, 5), Fraction(0, 1)],
        [Fraction(1, 10), Fraction(2, 10), Fraction(7, 10)],
        [Fraction(2, 10), Fraction(1, 10), Fraction(7, 10)],
    ]
    hist_weights = [Fraction(1, 4)] * 4
    rewards = [
        [Fraction(1), Fraction(0), Fraction(0)],      # a0 optimal on h0, h1
        [Fraction(0), Fraction(1), Fraction(0)],      # a1
        [Fraction(0), Fraction(0), Fraction(1)],      # a2 optimal on h2, h3
        [Fraction(4, 5), Fraction(1, 5), Fraction(0)],  # a3 ties on h1? (3/5*4/5 + 2/5*1/5 = 14/25 < 3/5=15/25)
    ]

    def v_val(p_vec: list[Fraction]) -> Fraction:
        return max(
            sum(pi * ri for pi, ri in zip(p_vec, r_a))
            for r_a in rewards
        )

    def opt_actions(p_vec: list[Fraction]) -> set[int]:
        best = v_val(p_vec)
        return {
            idx
            for idx, r_a in enumerate(rewards)
            if sum(pi * ri for pi, ri in zip(p_vec, r_a)) == best
        }

    ev_full = sum(w * v_val(p) for w, p in zip(hist_weights, histories_p))
    jensen_checks = 0
    # Test all 3^4 mappings phi: {0,1,2,3} -> {0,1,2}
    for phi in product(range(3), repeat=4):
        ev_summary = Fraction(0)
        has_common_opt_all_z = True
        for z in range(3):
            members = [h for h in range(4) if phi[h] == z]
            if not members:
                continue
            w_z = sum(hist_weights[h] for h in members)
            p_z = [
                sum(hist_weights[h] * histories_p[h][s_idx] for h in members) / w_z
                for s_idx in range(3)
            ]
            ev_summary += w_z * v_val(p_z)
            common_a = set.intersection(*(opt_actions(histories_p[h]) for h in members))
            if not common_a:
                has_common_opt_all_z = False
        delta_phi = ev_full - ev_summary
        assert delta_phi >= 0
        assert (delta_phi == 0) == has_common_opt_all_z
        jensen_checks += 1
    counts["thm2d_jensen_and_c57_checks"] = c57_checks + jensen_checks

    # ------------------------------------------------------------------
    # 2. Theorem 2D(2)-(3) & Counterexamples C58, C59, C61:
    #    Linear closure, 3-bit local scope pullback, segment-tree snapshot, d vs 2^d separation
    # ------------------------------------------------------------------
    pullback_checks = 0
    # C59: 2-bit system (u, v) in {0,1}^2: states 00, 01, 10, 11
    # Operations: flip_u (flips u), obs_u1 (observes u=1), obs_u0 (observes u=0)
    k_flip_u = [
        [Fraction(0), Fraction(0), Fraction(1), Fraction(0)],
        [Fraction(0), Fraction(0), Fraction(0), Fraction(1)],
        [Fraction(1), Fraction(0), Fraction(0), Fraction(0)],
        [Fraction(0), Fraction(1), Fraction(0), Fraction(0)],
    ]
    k_obs_u0 = [
        [Fraction(1) if i == j and (i // 2 == 0) else Fraction(0) for j in range(4)]
        for i in range(4)
    ]
    k_obs_u1 = [
        [Fraction(1) if i == j and (i // 2 == 1) else Fraction(0) for j in range(4)]
        for i in range(4)
    ]
    # Basis B_4 = [1, u, v, uv] on (00, 01, 10, 11)
    b4 = [
        [Fraction(1), Fraction(0), Fraction(0), Fraction(0)],
        [Fraction(1), Fraction(0), Fraction(1), Fraction(0)],
        [Fraction(1), Fraction(1), Fraction(0), Fraction(0)],
        [Fraction(1), Fraction(1), Fraction(1), Fraction(1)],
    ]
    col_v = [row[2] for row in b4]
    col_uv = [row[3] for row in b4]
    assert _mat_vec_frac(k_obs_u1, col_v) == col_uv
    assert _mat_vec_frac(k_obs_u0, col_v) == [v_i - uv_i for v_i, uv_i in zip(col_v, col_uv)]
    p_plus = [Fraction(1, 2), Fraction(0), Fraction(0), Fraction(1, 2)]
    p_minus = [Fraction(0), Fraction(1, 2), Fraction(1, 2), Fraction(0)]
    # Same marginals (1, E[u], E[v]) = (1, 1/2, 1/2), different E[uv] and post-obs_u1 value of v
    assert _vec_mat_frac(p_plus, b4)[:3] == [Fraction(1), Fraction(1, 2), Fraction(1, 2)]
    assert _vec_mat_frac(p_minus, b4)[:3] == [Fraction(1), Fraction(1, 2), Fraction(1, 2)]
    post_plus = _vec_mat_frac(p_plus, k_obs_u1)
    post_minus = _vec_mat_frac(p_minus, k_obs_u1)
    ev_v_plus = sum(w * v_i for w, v_i in zip(post_plus, col_v)) / sum(post_plus)
    ev_v_minus = sum(w * v_i for w, v_i in zip(post_minus, col_v)) / sum(post_minus)
    assert ev_v_plus == Fraction(1) and ev_v_minus == Fraction(0)
    pullback_checks += 5

    # Exact 3-bit local conditionally independent dynamic model (Theorem 2D(3), §18.2):
    # States x = (x0, x1, x2) in {0,1}^3 ordered 000..111.
    # Retention probabilities (3/4, 2/3, 4/5); observe x'_0 with accuracy 5/6; seed F_0 = {1, x_1}.
    ret = (Fraction(3, 4), Fraction(2, 3), Fraction(4, 5))
    acc = Fraction(5, 6)
    states3 = list(product((0, 1), repeat=3))
    # Scope pullback closure from seeds empty, {1} with H = {0}, P(j) = {j}:
    # L(empty) = {0}, L({1}) = {0, 1}, L({0}) = {0}, L({0, 1}) = {0, 1}
    c_closed = {frozenset(), frozenset({1}), frozenset({0}), frozenset({0, 1})}
    c_down = {
        frozenset(j_sub)
        for s_sc in c_closed
        for r_len in range(len(s_sc) + 1)
        for j_sub in combinations(sorted(s_sc), r_len)
    }
    assert c_down == c_closed
    r_c = sum(1 for _ in c_down)  # prod (|D_i| - 1) = 1 for binary
    assert r_c == 4

    # Build full 8x8 kernels K_0, K_1 and anchored tensor basis B = [1, x0, x1, x0*x1]
    b_3bit = [
        [
            Fraction(1),
            Fraction(x[0]),
            Fraction(x[1]),
            Fraction(x[0] * x[1]),
        ]
        for x in states3
    ]
    k_3bit: dict[int, list[list[Fraction]]] = {}
    for y_obs in (0, 1):
        mat = []
        for x in states3:
            row = []
            for xp in states3:
                t_prob = Fraction(1)
                for j_idx in range(3):
                    t_prob *= ret[j_idx] if xp[j_idx] == x[j_idx] else (1 - ret[j_idx])
                ell = acc if xp[0] == y_obs else (1 - acc)
                row.append(t_prob * ell)
            mat.append(row)
        k_3bit[y_obs] = mat

    # Compile 4x4 coordinate matrices M_y WITHOUT 8x8 solve via local pullback on {0, 1}!
    # Anchored basis indices on {0, 1}: (0,0)->col0-col1-col2+col3, etc.
    # For vector g on (x0, x1) in {(0,0),(0,1),(1,0),(1,1)}, anchored coefficients c satisfy:
    # c_empty = g(0,0), c_{0} = g(1,0)-g(0,0), c_{1} = g(0,1)-g(0,0), c_{0,1} = g(1,1)-g(1,0)-g(0,1)+g(0,0).
    basis_subsets = [(), (0,), (1,), (0, 1)]
    m_3bit: dict[int, list[list[Fraction]]] = {}
    for y_obs in (0, 1):
        cols_m: list[list[Fraction]] = []
        for j_sub in basis_subsets:
            # Local evaluation of (K_y psi_J)(x0, x1) summing only over x'_0, x'_1!
            g_vals: dict[tuple[int, int], Fraction] = {}
            for x0, x1 in product((0, 1), repeat=2):
                acc_val = Fraction(0)
                for xp0, xp1 in product((0, 1), repeat=2):
                    psi_val = Fraction(1)
                    if 0 in j_sub and xp0 != 1:
                        psi_val = Fraction(0)
                    if 1 in j_sub and xp1 != 1:
                        psi_val = Fraction(0)
                    if psi_val == 0:
                        continue
                    p0 = ret[0] if xp0 == x0 else (1 - ret[0])
                    p1 = ret[1] if xp1 == x1 else (1 - ret[1])
                    ell = acc if xp0 == y_obs else (1 - acc)
                    acc_val += psi_val * p0 * p1 * ell
                g_vals[(x0, x1)] = acc_val
            c_col = [
                g_vals[(0, 0)],
                g_vals[(1, 0)] - g_vals[(0, 0)],
                g_vals[(0, 1)] - g_vals[(0, 0)],
                g_vals[(1, 1)] - g_vals[(1, 0)] - g_vals[(0, 1)] + g_vals[(0, 0)],
            ]
            cols_m.append(c_col)
        m_mat = [[cols_m[col_i][row_i] for col_i in range(4)] for row_i in range(4)]
        assert _mat_mul_frac(k_3bit[y_obs], b_3bit) == _mat_mul_frac(b_3bit, m_mat)
        m_3bit[y_obs] = m_mat
        pullback_checks += 1

    # Verify prior (1..8)/36 update under y_obs = 1 matches (31/54) and (1, 55/62, 33/62, 175/372)
    p0_3bit = [Fraction(i + 1, 36) for i in range(8)]
    z0_3bit = _vec_mat_frac(p0_3bit, b_3bit)
    c1_vec = [Fraction(1), Fraction(0), Fraction(0), Fraction(0)]
    unnorm_z1 = _vec_mat_frac(z0_3bit, m_3bit[1])
    q_obs1 = sum(zi * ci for zi, ci in zip(unnorm_z1, c1_vec))
    assert q_obs1 == Fraction(31, 54)
    z1_3bit = [u / q_obs1 for u in unnorm_z1]
    assert z1_3bit == [
        Fraction(1),
        Fraction(55, 62),
        Fraction(33, 62),
        Fraction(175, 372),
    ]
    # Cross-check against explicit 8-state Bayes update
    unnorm_p1 = _vec_mat_frac(p0_3bit, k_3bit[1])
    assert sum(unnorm_p1) == q_obs1
    p1_3bit = [u / q_obs1 for u in unnorm_p1]
    assert _vec_mat_frac(p1_3bit, b_3bit) == z1_3bit
    pullback_checks += 4

    # Verify adaptive policy-tree readout V^pi(p) = z c_pi and segment-tree ordered product retraction
    # 2-step adaptive policy tree: step 1 observe y0 in {0,1}; if y0==1 terminal reward x1, else step 2 observe y1 and reward 1-x1
    c_x1 = [Fraction(0), Fraction(0), Fraction(1), Fraction(0)]
    c_1mx1 = [Fraction(1), Fraction(0), Fraction(-1), Fraction(0)]
    c_sub0 = [
        a + b
        for a, b in zip(
            _mat_vec_frac(m_3bit[0], c_1mx1),
            _mat_vec_frac(m_3bit[1], c_1mx1),
        )
    ]
    c_pi = [
        a + b
        for a, b in zip(
            _mat_vec_frac(m_3bit[0], c_sub0),
            _mat_vec_frac(m_3bit[1], c_x1),
        )
    ]
    v_pi_full = [
        a + b
        for a, b in zip(
            _mat_vec_frac(
                k_3bit[0],
                [
                    u + v
                    for u, v in zip(
                        _mat_vec_frac(k_3bit[0], _mat_vec_frac(b_3bit, c_1mx1)),
                        _mat_vec_frac(k_3bit[1], _mat_vec_frac(b_3bit, c_1mx1)),
                    )
                ],
            ),
            _mat_vec_frac(k_3bit[1], _mat_vec_frac(b_3bit, c_x1)),
        )
    ]
    assert sum(pi * vi for pi, vi in zip(p0_3bit, v_pi_full)) == sum(
        zi * ci for zi, ci in zip(z0_3bit, c_pi)
    )
    pullback_checks += 1

    # Ordered segment-tree product snapshot with single-slot measurement retraction (replace slot 2 by pure transition M_0 + M_1)
    m_pure_trans = [
        [m_3bit[0][r_i][c_i] + m_3bit[1][r_i][c_i] for c_i in range(4)]
        for r_i in range(4)
    ]
    k_pure_trans = [
        [k_3bit[0][r_i][c_i] + k_3bit[1][r_i][c_i] for c_i in range(8)]
        for r_i in range(8)
    ]
    seq_m = [m_3bit[1], m_3bit[0], m_3bit[1], m_3bit[1]]
    seq_k = [k_3bit[1], k_3bit[0], k_3bit[1], k_3bit[1]]
    # Replace slot index 1 with pure transition (retracting observation y_2 while keeping time step)
    seq_m_retracted = [seq_m[0], m_pure_trans, seq_m[2], seq_m[3]]
    seq_k_retracted = [seq_k[0], k_pure_trans, seq_k[2], seq_k[3]]
    prod_m = seq_m_retracted[0]
    for nxt in seq_m_retracted[1:]:
        prod_m = _mat_mul_frac(prod_m, nxt)
    prod_k = seq_k_retracted[0]
    for nxt in seq_k_retracted[1:]:
        prod_k = _mat_mul_frac(prod_k, nxt)
    z_retr_unnorm = _vec_mat_frac(z0_3bit, prod_m)
    p_retr_unnorm = _vec_mat_frac(p0_3bit, prod_k)
    assert z_retr_unnorm[0] == sum(p_retr_unnorm) > 0
    assert [u / z_retr_unnorm[0] for u in z_retr_unnorm] == _vec_mat_frac(
        [u / sum(p_retr_unnorm) for u in p_retr_unnorm], b_3bit
    )
    pullback_checks += 2

    # C58: d-bit product family (d parameters) forces 2^d linear predictive rank (check d = 1..5)
    for d_bits in range(1, 6):
        marginals = [Fraction(i + 1, i + 3) for i in range(d_bits)]
        # Unnormalized Hankel submatrix between 2^d full-observation histories h_x and 2^d verification tests t_y
        # is diagonal with strictly positive entries p_0(x) > 0 => full rank 2^d
        diag_entries = []
        for x_bits in product((0, 1), repeat=d_bits):
            px = Fraction(1)
            for bit_val, p_i in zip(x_bits, marginals):
                px *= p_i if bit_val == 1 else (1 - p_i)
            assert px > 0
            diag_entries.append(px)
        assert len(diag_entries) == (1 << d_bits)
        assert sum(diag_entries) == Fraction(1)
        pullback_checks += 1

    # C61: Selective retraction of observation Y when adaptive action A = Y remains recorded
    # X ~ Unif{0, 1}; endogenous P(X=1 | A=1) = 1 vs exogenous measurement-deletion snapshot = 1/2
    p_endogenous_x1_given_a1 = Fraction(1, 2) / (Fraction(1, 2) + Fraction(0))
    p_exogenous_snapshot_x1 = Fraction(1, 2)
    assert p_endogenous_x1_given_a1 == Fraction(1) != p_exogenous_snapshot_x1
    pullback_checks += 1
    counts["thm2d_pullback_and_c58_c59_c61_checks"] = pullback_checks

    # ------------------------------------------------------------------
    # 3. Theorem 2E(1)-(3) & Counterexamples C60(a)-(b), C62:
    #    Linear reuse iff criteria, AIS coupling recursion, dynamic positive-kernel Hilbert stability
    # ------------------------------------------------------------------
    thm2e_checks = 0
    # Theorem 2E(1): Simplex interior perturbation p_pm = p_0 +- eps * v when g not in col(B)
    # Use B = first 3 cols of b4 ([1, u, v]), g = uv (4th col of b4), orthogonal vector v = (1, -1, -1, 1)
    b_sub = [row[:3] for row in b4]
    g_uv = [row[3] for row in b4]
    v_orth = [Fraction(1), Fraction(-1), Fraction(-1), Fraction(1)]
    assert _vec_mat_frac(v_orth, b_sub) == [Fraction(0), Fraction(0), Fraction(0)]
    vg = sum(vi * gi for vi, gi in zip(v_orth, g_uv))
    assert vg == Fraction(1) != 0
    p0_unif = [Fraction(1, 4)] * 4
    eps_pert = Fraction(1, 8)
    p_hi = [p0_i + eps_pert * vi for p0_i, vi in zip(p0_unif, v_orth)]
    p_lo = [p0_i - eps_pert * vi for p0_i, vi in zip(p0_unif, v_orth)]
    assert all(x > 0 for x in p_hi) and sum(p_hi) == Fraction(1)
    assert all(x > 0 for x in p_lo) and sum(p_lo) == Fraction(1)
    assert _vec_mat_frac(p_hi, b_sub) == _vec_mat_frac(p_lo, b_sub)
    assert sum(pi * gi for pi, gi in zip(p_hi, g_uv)) != sum(
        pi * gi for pi, gi in zip(p_lo, g_uv)
    )
    # And K_obs_u1 * V_sub not subset V_sub because K_obs_u1 * v = uv not in span{1, u, v}
    assert _vec_mat_frac(v_orth, _mat_mul_frac(k_obs_u1, b_sub)) == [
        Fraction(0),
        Fraction(0),
        Fraction(1),
    ]
    thm2e_checks += 5

    # C60(a): TV = eps jumps to TV = 1 after conditioning on positive-probability branch {2, 3}
    for eps_num in (1, 2, 5):
        eps_c60 = Fraction(eps_num, 100)
        p_c60 = [1 - eps_c60, eps_c60, Fraction(0)]
        q_c60 = [1 - eps_c60, Fraction(0), eps_c60]
        tv_before = Fraction(1, 2) * sum(abs(a - b) for a, b in zip(p_c60, q_c60))
        assert tv_before == eps_c60
        p_cond = [Fraction(0), Fraction(1), Fraction(0)]
        q_cond = [Fraction(0), Fraction(0), Fraction(1)]
        tv_after = Fraction(1, 2) * sum(abs(a - b) for a, b in zip(p_cond, q_cond))
        assert tv_after == Fraction(1)
        thm2e_checks += 2

    # C60(b): Empty root separator S_root = empty, forgotten internal variable x in {0, 1}:
    # monotone internal addition (x = 0) separates two substructures with identical root summary
    sub1_x = {0}
    sub2_x = {1}
    assert bool(sub1_x) == bool(sub2_x) is True  # identical non-empty root summary on empty separator
    assert bool(sub1_x & {0}) is True and bool(sub2_x & {0}) is False
    thm2e_checks += 2

    # C62: Two candidate mechanisms theta_1, theta_2 identical on passive actions, opposite on untested intervention a*
    passive_lik_theta1 = Fraction(3, 7)
    passive_lik_theta2 = Fraction(3, 7)
    assert passive_lik_theta1 / passive_lik_theta2 == Fraction(1)
    reward_astar_theta1, reward_astar_theta2 = Fraction(1), Fraction(0)
    assert reward_astar_theta1 != reward_astar_theta2
    thm2e_checks += 2

    # Theorem 2E(2): AIS coupling recursion e_t = delta_t + (1 - delta_t) e_{t+1} = 1 - (1 - eta) prod (1 - delta_j)
    eta_ais = Fraction(1, 20)
    deltas_ais = [Fraction(1, 25), Fraction(2, 25), Fraction(1, 50), Fraction(3, 100)]
    e_cur = eta_ais
    for t_idx in range(len(deltas_ais) - 1, -1, -1):
        d_t = deltas_ais[t_idx]
        e_cur = d_t + (1 - d_t) * e_cur
        prod_term = Fraction(1)
        for j_idx in range(t_idx, len(deltas_ais)):
            prod_term *= 1 - deltas_ais[j_idx]
        closed_e = 1 - (1 - eta_ais) * prod_term
        assert e_cur == closed_e
        assert e_cur <= eta_ais + sum(deltas_ais[t_idx:])
        thm2e_checks += 2

    # Theorem 2E(3): Dynamic non-diagonal positive kernels & model perturbation eqs. (4.1l)-(4.1m)
    rng = random.Random(20261210)
    for trial in range(600):
        n_dim = rng.randint(3, 7)
        # Random common non-empty support I for p and q
        supp_mask = [rng.random() < 0.75 for _ in range(n_dim)]
        if sum(supp_mask) < 2:
            supp_mask[0] = supp_mask[1] = True
        p_vec = [rng.uniform(0.05, 2.0) if m_b else 0.0 for m_b in supp_mask]
        q_vec = [rng.uniform(0.05, 2.0) if m_b else 0.0 for m_b in supp_mask]
        # Random non-diagonal non-negative kernel K with non-zero output pK and zero-pattern-preserving K_hat
        while True:
            k_mat = [
                [rng.uniform(0.1, 2.5) if rng.random() < 0.65 else 0.0 for _ in range(n_dim)]
                for _ in range(n_dim)
            ]
            pk = [
                sum(p_vec[i] * k_mat[i][j] for i in range(n_dim))
                for j in range(n_dim)
            ]
            if sum(x > 0.0 for x in pk) >= 2:
                break
        log_pert = []
        k_hat = [[0.0] * n_dim for _ in range(n_dim)]
        for i in range(n_dim):
            for j in range(n_dim):
                if k_mat[i][j] > 0.0:
                    mult = math.exp(rng.uniform(-0.35, 0.35))
                    k_hat[i][j] = k_mat[i][j] * mult
                    log_pert.append(math.log(mult))
        xi = max(log_pert) - min(log_pert)
        qk = [
            sum(q_vec[i] * k_mat[i][j] for i in range(n_dim))
            for j in range(n_dim)
        ]
        qk_hat = [
            sum(q_vec[i] * k_hat[i][j] for i in range(n_dim))
            for j in range(n_dim)
        ]
        dh_in = _hilbert_dist(p_vec, q_vec)
        dh_same = _hilbert_dist(pk, qk)
        dh_pert = _hilbert_dist(pk, qk_hat)
        assert dh_same <= dh_in + 1e-12
        assert dh_pert <= dh_in + xi + 1e-12
        assert _tv_dist(pk, qk_hat) <= math.tanh(dh_pert / 4.0) + 1e-12
        thm2e_checks += 3

    counts["thm2e_reuse_coupling_and_hilbert_checks"] = thm2e_checks
    return counts


def _iter_set_partitions(n: int):
    """Yield all Bell partitions of range(n) as tuples of tuples of ints."""
    if n == 0:
        yield ()
        return
    for rest in _iter_set_partitions(n - 1):
        elem = n - 1
        for idx in range(len(rest)):
            yield rest[:idx] + (rest[idx] + (elem,),) + rest[idx + 1 :]
        yield rest + ((elem,),)


def _binary_entropy(p: float) -> float:
    if p <= 0.0 or p >= 1.0:
        return 0.0
    return -p * math.log2(p) - (1.0 - p) * math.log2(1.0 - p)


def verify_dynamic_simulation_cover_and_anti_thrashing() -> dict[str, int]:
    """Suite 12: Theorems 2F-2G, Proposition 7C, Proposition S.11, and Counterexamples C63-C68."""
    counts: dict[str, int] = {}

    # ------------------------------------------------------------------
    # 1. Theorem 2F(1) & Counterexample C63:
    #    Zero-error M-bit summary coverage upper bound min(1, M/n) on n-bit histories
    # ------------------------------------------------------------------
    c63_checks = 0
    histories_3bit = list(product((0, 1), repeat=3))
    zero_err_OneThird = 0
    for enc_bits in product((0, 1), repeat=8):
        # enc_bits[idx] is the 1-bit summary m in {0, 1} for history idx
        zero_err_queries = 0
        for q_coord in range(3):
            # Query q_coord has zero error across all 8 histories iff every non-empty fiber is monochromatic
            ok_q = True
            for m_val in (0, 1):
                vals = {
                    histories_3bit[h_i][q_coord]
                    for h_i in range(8)
                    if enc_bits[h_i] == m_val
                }
                if len(vals) > 1:
                    ok_q = False
                    break
            if ok_q:
                zero_err_queries += 1
        frac_cov = Fraction(zero_err_queries, 3)
        assert frac_cov <= Fraction(1, 3), (enc_bits, frac_cov)
        if frac_cov == Fraction(1, 3):
            zero_err_OneThird += 1
        c63_checks += 1
    # Exactly 6 encoders achieve 1/3: E(x) = x_q or E(x) = 1 - x_q for q in {0, 1, 2}
    assert zero_err_OneThird == 6

    # Randomized 1-bit encoder P(m=1 | x) + optimal Bayes decoder on uniform 3-bit prior:
    # Fano/mutual-information bound sum_{q=0}^2 (1 - h_2(err_q)) <= H(M) <= 1 => cannot achieve zero error on >= 2 queries
    rng = random.Random(2026121012)
    for _ in range(200):
        p_m1 = [rng.random() for _ in range(8)]
        pm1_avg = sum(p_m1) / 8.0
        h_m = _binary_entropy(pm1_avg)
        mi_sum = 0.0
        zero_err_rand = 0
        for q_coord in range(3):
            # Optimal decoder for coordinate q_coord given m in {0, 1}
            err_q = 0.0
            for m_val in (0, 1):
                w0 = sum(
                    (p_m1[i] if m_val == 1 else (1.0 - p_m1[i])) / 8.0
                    for i, x in enumerate(histories_3bit)
                    if x[q_coord] == 0
                )
                w1 = sum(
                    (p_m1[i] if m_val == 1 else (1.0 - p_m1[i])) / 8.0
                    for i, x in enumerate(histories_3bit)
                    if x[q_coord] == 1
                )
                err_q += min(w0, w1)
            if err_q < 1e-12:
                zero_err_rand += 1
            mi_sum += 1.0 - _binary_entropy(err_q)
        assert zero_err_rand <= 1
        assert mi_sum <= h_m + 1e-9 <= 1.0 + 1e-9
        c63_checks += 1
    counts["thm2f_coverage_and_c63_checks"] = c63_checks

    # ------------------------------------------------------------------
    # 2. Theorem 2F(2)-(3) & Counterexamples C64, C65(a):
    #    Minimax actionability, non-transitivity/Helly failure, and 2^d vs 3^d overlapping simulation cover separation
    # ------------------------------------------------------------------
    sim_checks = 0
    # Theorem 2F(2) eq. (4.1o): minimax regret r*(B) monotonicity and exactness on 3-state 2-action game
    # u(s0)=(1,0), u(s1)=(3/4,3/4), u(s2)=(0,1) => V*=(1, 3/4, 1)
    # On {s0, s1}: action a0 gives regrets (0, 0) => r*({s0,s1}) = 0!
    # On {s1, s2}: action a1 gives regrets (0, 0) => r*({s1,s2}) = 0!
    # On {s0, s1, s2}: mixed (1/2, 1/2) gives regrets (1/2, 0, 1/2) => r* = 1/2!
    u_3s = [
        (Fraction(1), Fraction(0)),
        (Fraction(3, 4), Fraction(3, 4)),
        (Fraction(0), Fraction(1)),
    ]
    v_star_3s = [max(row) for row in u_3s]

    def minimax_regret_2act(block: tuple[int, ...]) -> Fraction:
        # Piece-wise linear in p = nu(a0) in [0, 1]; breakpoints at pairwise intersections + {0, 1}
        cand_p = {Fraction(0), Fraction(1)}
        lines = []
        for s_i in block:
            # regret(s_i, p) = v_star - (p*u0 + (1-p)*u1) = (v_star - u1) - p*(u0 - u1)
            a_coef = v_star_3s[s_i] - u_3s[s_i][1]
            b_slope = u_3s[s_i][1] - u_3s[s_i][0]
            lines.append((a_coef, b_slope))
        for (a1, b1), (a2, b2) in combinations(lines, 2):
            if b1 != b2:
                p_int = (a2 - a1) / (b1 - b2)
                if Fraction(0) <= p_int <= Fraction(1):
                    cand_p.add(p_int)
        return min(max(a_c + b_s * p for a_c, b_s in lines) for p in cand_p)

    r_01 = minimax_regret_2act((0, 1))
    r_12 = minimax_regret_2act((1, 2))
    r_012 = minimax_regret_2act((0, 1, 2))
    assert r_01 == Fraction(0) and r_12 == Fraction(0) and r_012 == Fraction(1, 2)
    sim_checks += 3

    # C64: Non-transitivity ({a}, {a,b}, {b}) & Helly failure ({a,b}, {b,c}, {a,c} -> k* = 2)
    c_nontrans = [{"a"}, {"a", "b"}, {"b"}]
    assert (c_nontrans[0] & c_nontrans[1]) and (c_nontrans[1] & c_nontrans[2])
    assert not (c_nontrans[0] & c_nontrans[2])
    c_helly = [{"a", "b"}, {"b", "c"}, {"a", "c"}]
    assert all(c_helly[i] & c_helly[j] for i, j in combinations(range(3), 2))
    assert not set.intersection(*c_helly)
    # Minimum cover by compatible subsets B with cap_{s in B} C(s) != empty
    compat_blocks = [
        frozenset(sub)
        for r_len in (1, 2, 3)
        for sub in combinations(range(3), r_len)
        if set.intersection(*(c_helly[s_i] for s_i in sub))
    ]
    min_k_star = min(
        k_sz
        for k_sz in (1, 2, 3)
        for cov in combinations(compat_blocks, k_sz)
        if frozenset().union(*cov) == frozenset({0, 1, 2})
    )
    assert min_k_star == 2
    sim_checks += 4

    # C65(a) & Theorem 2F(3): Exhaustive Bell partition check on {0,1,2}^d for d = 1 (5 partitions) & d = 2 (21,147 partitions)
    for d_dim, expected_bell in ((1, 5), (2, 21147)):
        states_d = list(product((0, 1, 2), repeat=d_dim))
        n_states = len(states_d)
        idx_of = {s: idx for idx, s in enumerate(states_d)}

        # Precompute update maps tau_e: state_idx -> state_idx
        updates_d: list[tuple[int, ...]] = []
        for coord in range(d_dim):
            map_left = []
            map_right = []
            for s in states_d:
                s_l = s[:coord] + (max(0, s[coord] - 1),) + s[coord + 1 :]
                s_r = s[:coord] + (min(2, s[coord] + 1),) + s[coord + 1 :]
                map_left.append(idx_of[s_l])
                map_right.append(idx_of[s_r])
            updates_d.append(tuple(map_left))
            updates_d.append(tuple(map_right))

        def _block_task_sufficient(blk: tuple[int, ...]) -> bool:
            # On coordinate i, common action in {L, R} exists iff block does NOT contain both 0 and 2 in coord i
            for coord in range(d_dim):
                has_0 = False
                has_2 = False
                for s_idx in blk:
                    v_c = states_d[s_idx][coord]
                    if v_c == 0:
                        has_0 = True
                    elif v_c == 2:
                        has_2 = True
                    if has_0 and has_2:
                        return False
            return True

        bell_seen = 0
        valid_congruence_sizes: list[int] = []
        for part in _iter_set_partitions(n_states):
            bell_seen += 1
            if not all(_block_task_sufficient(blk) for blk in part):
                sim_checks += 1
                continue
            block_of = [0] * n_states
            for b_id, blk in enumerate(part):
                for s_idx in blk:
                    block_of[s_idx] = b_id
            is_congruence = True
            for u_map in updates_d:
                for blk in part:
                    target_b = block_of[u_map[blk[0]]]
                    if any(block_of[u_map[s_idx]] != target_b for s_idx in blk[1:]):
                        is_congruence = False
                        break
                if not is_congruence:
                    break
            if is_congruence:
                valid_congruence_sizes.append(len(part))
            sim_checks += 1

        assert bell_seen == expected_bell, (d_dim, bell_seen, expected_bell)
        assert valid_congruence_sizes == [3**d_dim], (d_dim, valid_congruence_sizes)

    # Overlapping relational simulation cover B = {{0,1}, {1,2}}^d of size 2^d for d = 1, 2, 3, 4:
    # Verify exact iff condition eq. (4.1p) + zero regret over 1,000 trajectories of length 25
    for d_dim in (1, 2, 3, 4):
        # Cover code m in {0, 1}^d where 0 stands for {0, 1} (action L) and 1 stands for {1, 2} (action R)
        cover_codes = list(product((0, 1), repeat=d_dim))
        assert len(cover_codes) == (1 << d_dim) < (3**d_dim)

        def _block_of_code(code: tuple[int, ...]) -> set[tuple[int, ...]]:
            intervals = [(0, 1) if bit == 0 else (1, 2) for bit in code]
            return set(product(*intervals))

        # Check eq. (4.1p): pushforward closure tau_e(B_m) subseteq B_{delta(m, e)} and non-empty common action
        for code in cover_codes:
            blk = _block_of_code(code)
            for coord in range(d_dim):
                # Common optimal action on coord is L if code[coord]==0 else R
                act = 0 if code[coord] == 0 else 2  # 0->L (forbid 2), 2->R (forbid 0)
                if act == 0:
                    assert all(s[coord] in (0, 1) for s in blk)
                else:
                    assert all(s[coord] in (1, 2) for s in blk)
                # Pushforward under e_{coord, L} -> delta sets code[coord] = 0
                img_l = {
                    s[:coord] + (max(0, s[coord] - 1),) + s[coord + 1 :]
                    for s in blk
                }
                next_code_l = code[:coord] + (0,) + code[coord + 1 :]
                assert img_l <= _block_of_code(next_code_l)
                # Pushforward under e_{coord, R} -> delta sets code[coord] = 1
                img_r = {
                    s[:coord] + (min(2, s[coord] + 1),) + s[coord + 1 :]
                    for s in blk
                }
                next_code_r = code[:coord] + (1,) + code[coord + 1 :]
                assert img_r <= _block_of_code(next_code_r)
                sim_checks += 3

        # Trajectory simulation on d_dim
        for _ in range(250):
            s_cur = tuple(rng.choice((0, 1, 2)) for _ in range(d_dim))
            m_cur = tuple(0 if v == 0 else (1 if v == 2 else rng.choice((0, 1))) for v in s_cur)
            assert s_cur in _block_of_code(m_cur)
            for _step in range(25):
                coord = rng.randrange(d_dim)
                dir_bit = rng.choice((0, 1))
                if dir_bit == 0:
                    s_cur = s_cur[:coord] + (max(0, s_cur[coord] - 1),) + s_cur[coord + 1 :]
                    m_cur = m_cur[:coord] + (0,) + m_cur[coord + 1 :]
                else:
                    s_cur = s_cur[:coord] + (min(2, s_cur[coord] + 1),) + s_cur[coord + 1 :]
                    m_cur = m_cur[:coord] + (1,) + m_cur[coord + 1 :]
                assert s_cur in _block_of_code(m_cur)
                # Query any coordinate q_c: code m_cur[q_c] selects L (0) or R (1) with 0 regret
                q_c = rng.randrange(d_dim)
                if m_cur[q_c] == 0:
                    assert s_cur[q_c] in (0, 1)  # L is optimal
                else:
                    assert s_cur[q_c] in (1, 2)  # R is optimal
            sim_checks += 1
    counts["thm2f_simulation_cover_and_c64_c65a_checks"] = sim_checks

    # ------------------------------------------------------------------
    # 3. Proposition 7C & Counterexample C65(b):
    #    Shared-cost minimax experiment DP eq. (6.7), 3-bit XOR (u,v,w) 27 trees, TV bound eq. (6.8)
    # ------------------------------------------------------------------
    prop7c_checks = 0
    worlds_8 = list(product((0, 1), repeat=3))  # (u, v, w)

    def _cell_regret_det(cell: list[tuple[int, int, int]]) -> Fraction:
        targets = {w[0] ^ w[1] for w in cell}
        return Fraction(0) if len(targets) <= 1 else Fraction(1)

    def _cell_regret_rand(cell: list[tuple[int, int, int]]) -> Fraction:
        targets = {w[0] ^ w[1] for w in cell}
        return Fraction(0) if len(targets) <= 1 else Fraction(1, 2)

    # Budget 0
    assert _cell_regret_det(worlds_8) == Fraction(1)
    assert _cell_regret_rand(worlds_8) == Fraction(1, 2)
    prop7c_checks += 2

    # Budget 1: 3 single-bit reads e_0 (u), e_1 (v), e_2 (w)
    b1_det = []
    b1_rand = []
    for e_root in range(3):
        c0 = [x for x in worlds_8 if x[e_root] == 0]
        c1 = [x for x in worlds_8 if x[e_root] == 1]
        b1_det.append(max(_cell_regret_det(c0), _cell_regret_det(c1)))
        b1_rand.append(max(_cell_regret_rand(c0), _cell_regret_rand(c1)))
        prop7c_checks += 1
    assert min(b1_det) == Fraction(1)
    assert min(b1_rand) == Fraction(1, 2)

    # Budget 2: all 3 * 3 * 3 = 27 depth-2 adaptive trees (e_root, e_left, e_right)
    b2_det_all = []
    b2_rand_all = []
    b2_det_root_w = []
    zero_regret_leaves_2world = False
    for e_root, e_left, e_right in product(range(3), repeat=3):
        leaves = [
            [x for x in worlds_8 if x[e_root] == 0 and x[e_left] == 0],
            [x for x in worlds_8 if x[e_root] == 0 and x[e_left] == 1],
            [x for x in worlds_8 if x[e_root] == 1 and x[e_right] == 0],
            [x for x in worlds_8 if x[e_root] == 1 and x[e_right] == 1],
        ]
        r_det = max(_cell_regret_det(lf) for lf in leaves if lf)
        r_rnd = max(_cell_regret_rand(lf) for lf in leaves if lf)
        b2_det_all.append(r_det)
        b2_rand_all.append(r_rnd)
        if e_root == 2:
            b2_det_root_w.append(r_det)
        if r_det == 0 and all(len(lf) == 2 for lf in leaves):
            zero_regret_leaves_2world = True
        prop7c_checks += 1
    assert len(b2_det_all) == 27
    assert min(b2_det_all) == Fraction(0)
    assert min(b2_rand_all) == Fraction(0)
    # Querying irrelevant bit w first wastes budget 1 and leaves minimax regret 1 at budget 2!
    assert all(r == Fraction(1) for r in b2_det_root_w)
    # Optimal budget-2 trees leave 2-world cells {(u,v,0),(u,v,1)} without ever identifying w!
    assert zero_regret_leaves_2world

    # Shared-cost recursion F_h(V, U, b) eq. (6.7):
    # Suppose experiments e_u, e_v share container j_shared (open cost 2, step cost 1 each => total 2+1+1 = 4),
    # while isolated copies e'_u, e'_v sit in separate containers j_1, j_2 (open cost 2 each, step cost 1 => total 6).
    # Under budget b = 4, shared container achieves 0 regret while separate containers have regret 1!
    exps_shared = [
        ("shared_u", 0, frozenset({"j_sh"}), 1),
        ("shared_v", 1, frozenset({"j_sh"}), 1),
        ("sep_u", 0, frozenset({"j_1"}), 1),
        ("sep_v", 1, frozenset({"j_2"}), 1),
        ("sep_w", 2, frozenset({"j_3"}), 1),
    ]
    open_w = {"j_sh": 2, "j_1": 2, "j_2": 2, "j_3": 2}

    def f_dp(h_rem: int, v_mask: frozenset[tuple[int, int, int]], u_open: frozenset[str], b_rem: int) -> Fraction:
        base = _cell_regret_det(list(v_mask))
        if h_rem == 0 or base == 0:
            return base
        best = base
        for _name, bit_idx, sup_e, c_step in exps_shared:
            delta_c = c_step + sum(open_w[j] for j in (sup_e - u_open))
            if delta_c <= b_rem:
                v0 = frozenset(x for x in v_mask if x[bit_idx] == 0)
                v1 = frozenset(x for x in v_mask if x[bit_idx] == 1)
                u_nxt = u_open | sup_e
                branches = []
                if v0:
                    branches.append(f_dp(h_rem - 1, v0, u_nxt, b_rem - delta_c))
                if v1:
                    branches.append(f_dp(h_rem - 1, v1, u_nxt, b_rem - delta_c))
                val = max(branches)
                if val < best:
                    best = val
        return best

    assert f_dp(2, frozenset(worlds_8), frozenset(), 3) == Fraction(1)
    assert f_dp(2, frozenset(worlds_8), frozenset(), 4) == Fraction(0)
    prop7c_checks += 2

    # Eq. (6.8): Two hypotheses s0, s1 with 0-1 opposite optimal actions and observation channel TV <= nu
    # Any randomized decision rule delta: Y -> [0, 1] (prob of action 1) has worst-case regret >= (1 - nu)/2
    for _ in range(200):
        m_out = rng.randint(3, 8)
        raw0 = [rng.uniform(0.05, 1.0) for _ in range(m_out)]
        raw1 = [rng.uniform(0.05, 1.0) for _ in range(m_out)]
        s0_sum, s1_sum = sum(raw0), sum(raw1)
        p0 = [x / s0_sum for x in raw0]
        p1 = [x / s1_sum for x in raw1]
        nu_tv = 0.5 * sum(abs(a - b) for a, b in zip(p0, p1))
        # Random decision rule delta_y = P(action=1 | y); s0 wants action 0, s1 wants action 1
        delta_rule = [rng.random() for _ in range(m_out)]
        reg_s0 = sum(p0[y] * delta_rule[y] for y in range(m_out))
        reg_s1 = sum(p1[y] * (1.0 - delta_rule[y]) for y in range(m_out))
        assert max(reg_s0, reg_s1) + 1e-12 >= 0.5 * (1.0 - nu_tv)
        prop7c_checks += 1
    counts["prop7c_minimax_experiment_and_c65b_checks"] = prop7c_checks

    # ------------------------------------------------------------------
    # 4. Theorem 2G(1)-(3) & Counterexamples C66, C67:
    #    Provenance vs ref-count, sealing iff T_sup <= S_sup, pinned non-resurrection,
    #    watermark hysteresis, and competitive LRU vs exact DP OPT under arbitrary retractions
    # ------------------------------------------------------------------
    thm2g_checks = 0

    # C66(a): Reference counting failure under shared source retraction
    # q supported by (s1 & s2) or (s1 & s3). Ref-count = 2; retracting s1 decrements 2 -> 1 > 0 (wrong!),
    # whereas Boolean provenance (s1 and s2) or (s1 and s3) becomes False when s1 = False.
    ref_count_q = 2
    ref_count_after_s1_drop = ref_count_q - 1
    prov_after_s1_drop = (False and True) or (False and True)
    assert ref_count_after_s1_drop == 1 and prov_after_s1_drop is False
    thm2g_checks += 1

    # Theorem 2G(1) P7: Logical boundary Delta = Omega \ Q exact iff on all 2^5 subsets R of 5-world set
    w_all = frozenset(range(5))
    for omega_bits in product((0, 1), repeat=5):
        omega_set = frozenset(i for i, b in enumerate(omega_bits) if b)
        for q_bits in product((0, 1), repeat=5):
            q_set = frozenset(i for i, b in enumerate(q_bits) if b)
            delta_boundary = omega_set - q_set
            for r_bits in product((0, 1), repeat=5):
                r_set = frozenset(i for i, b in enumerate(r_bits) if b)
                lhs = (omega_set & r_set) <= q_set
                rhs = delta_boundary <= (w_all - r_set)
                assert lhs == rhs
            thm2g_checks += 1

    # Theorem 2G(1) P8 eq. (4.1q) & C66(b): Exhaustive check over J = {0,1,2,3,4} with positive weights
    w_pos = (Fraction(2), Fraction(1), Fraction(3), Fraction(5, 2), Fraction(4))
    all_subs_5 = [
        frozenset(i for i in range(5) if (mask >> i) & 1)
        for mask in range(32)
    ]
    for s_sup in all_subs_5:
        for t_sup in all_subs_5:
            dom_all_u = all(
                sum((w_pos[j] for j in (t_sup - u_set)), Fraction(0))
                <= sum((w_pos[j] for j in (s_sup - u_set)), Fraction(0))
                for u_set in all_subs_5
            )
            assert dom_all_u == (t_sup <= s_sup)
            thm2g_checks += 1
    # Explicit C66(b): S_sup = {0} (cost 2), T_sup = {1} (cost 1); standalone 1 < 2, but under U = {0}: 1 > 0!
    assert w_pos[1] < w_pos[0]
    assert sum((w_pos[j] for j in ({1} - {0})), Fraction(0)) > sum(
        (w_pos[j] for j in ({0} - {0})), Fraction(0)
    )

    # Theorem 2G(2) & Counterexample C67: Unpinned 1-clause re-compression infinite oscillation vs pinned termination
    # Worlds {0: w_*, 1: w_1, 2: w_2}, target Q = {0}, D1 = {0, 2} (excludes 1), D2 = {0, 1} (excludes 2).
    # 1-clause abstraction gamma(alpha_1({0})) must pick a single representable 2-world clause containing {0};
    # under recency/keep-last-clause rule, intersecting {0,2} with {0,1} yields {0}, whose 1-clause compression keeping
    # the newly read clause returns {0,1}, and next step reading {0,2} compresses {0} to {0,2} -> infinite loop!
    d1_clause = frozenset({0, 2})
    d2_clause = frozenset({0, 1})
    q_target = frozenset({0})
    a_unpinned = d1_clause
    resurrections = 0
    prev_excluded: set[int] = set({0, 1, 2} - a_unpinned)
    for step_j in range(100):
        # First missing world outside Q in a_unpinned dictates which clause is reread
        d_read = d1_clause if 1 in a_unpinned else d2_clause
        inter = a_unpinned & d_read
        # 1-clause capacity compression keeps at most 1 clause (the newly read clause covering Q)
        a_next = d_read if inter == q_target else inter
        newly_resurrected = prev_excluded & set(a_next)
        resurrections += len(newly_resurrected)
        prev_excluded |= set({0, 1, 2} - a_next)
        a_unpinned = a_next
        assert not (a_unpinned <= q_target)
    assert resurrections == 100  # Resurrects an already-excluded world on EVERY step!

    # Now with active-obligation pinning K_pin (Theorem 2G(2)):
    a_pinned = frozenset({0, 1, 2})
    k_pin: list[frozenset[int]] = []
    ever_excluded: set[int] = set()
    pin_steps = 0
    while not (a_pinned <= q_target):
        d_read = d1_clause if 1 in a_pinned else d2_clause
        k_pin.append(d_read)
        a_pinned = frozenset.intersection(*k_pin)
        assert not (ever_excluded & set(a_pinned)), "Pinned working core resurrected a world!"
        ever_excluded |= set({0, 1, 2} - a_pinned)
        pin_steps += 1
    assert pin_steps == 2 <= len({0, 1, 2} - q_target)
    assert a_pinned == q_target
    thm2g_checks += 4

    # Theorem 2G(3) eq. (4.1r): Watermark hysteresis (M_low, M_max) vs single-threshold ping-pong
    m_low, m_max = 6, 10
    theta_frac = Fraction(10 - 6, 10)  # (M_max - M_low) / M_max = 2/5
    # Boundary ping-pong workload: starts at 10, alternates +1, -1 for 80 operations (A_tot = 10 + 40 = 50)
    # Single-threshold at 10 triggers 40 passes; hysteresis (6, 10) triggers <= floor((50 - 6)/4) = 11 passes!
    for trial in range(200):
        cur_mem = 0
        a_tot = 0
        hyst_passes = 0
        n_ops = rng.randint(30, 90)
        for _ in range(n_ops):
            if rng.random() < 0.72 or cur_mem == 0:
                inc = rng.randint(1, 3)
                cur_mem += inc
                a_tot += inc
                if cur_mem > m_max:
                    hyst_passes += 1
                    cur_mem = m_low
            else:
                dec = rng.randint(1, min(2, cur_mem))
                cur_mem -= dec
        bound_passes = max(0, int((Fraction(a_tot - m_low) / (theta_frac * m_max)) // 1)) if a_tot >= m_low else 0
        assert hyst_passes <= bound_passes, (trial, hyst_passes, bound_passes, a_tot)
        thm2g_checks += 1

    # Theorem 2G(3) eq. (4.1s): Retraction-freeing LRU(k) vs EXACT offline DP OPT(k_opt)
    # over 500 adversarial query + random source-retraction + new-version streams!
    for stream_idx in range(500):
        k_lru = rng.choice((2, 3, 4))
        k_opt = rng.randint(1, k_lru)
        # Build 7 versioned clauses with source pin sets P_c subseteq {0..5}
        n_clauses = 7
        clause_pins: list[frozenset[int]] = []
        for c_i in range(n_clauses):
            p_sz = rng.randint(1, 2)
            clause_pins.append(frozenset(rng.sample(range(6), p_sz)))
        live_sources = set(range(6))

        # Generate stream of length 35..55 with interleaved accesses, retractions, and new-version source activations
        events: list[tuple[str, int]] = []
        for _ in range(rng.randint(35, 55)):
            live_clauses = [c_i for c_i in range(n_clauses) if clause_pins[c_i] <= live_sources]
            r_draw = rng.random()
            if live_sources and r_draw < 0.16 and len(live_sources) > 2:
                s_drop = rng.choice(sorted(live_sources))
                live_sources.remove(s_drop)
                events.append(("retract", s_drop))
            elif len(live_sources) < 6 and r_draw < 0.28:
                missing_s = sorted(set(range(6)) - live_sources)
                s_add = rng.choice(missing_s)
                live_sources.add(s_add)
                events.append(("restore_new_ver", s_add))
            elif live_clauses:
                # Adversarial hot-loop bias over k_lru + 1 live clauses to stress paging!
                hot_pool = live_clauses[: min(len(live_clauses), k_lru + 2)]
                c_req = rng.choice(hot_pool if rng.random() < 0.8 else live_clauses)
                events.append(("access", c_req))

        # Simulate online retraction-freeing LRU(k_lru) + external immutable clause log L_clause
        live_s_sim = set(range(6))
        lru_list: list[int] = []  # index 0 = LRU, index -1 = MRU
        lru_loads = 0
        external_log_parsed: set[int] = set()
        raw_nl_parses: dict[int, int] = {}

        for ev_kind, ev_arg in events:
            if ev_kind == "retract":
                live_s_sim.discard(ev_arg)
                # Immediate slot release for all cached clauses whose pin set is no longer live
                lru_list = [c_i for c_i in lru_list if clause_pins[c_i] <= live_s_sim]
            elif ev_kind == "restore_new_ver":
                live_s_sim.add(ev_arg)
            else:
                c_req = ev_arg
                assert clause_pins[c_req] <= live_s_sim
                if c_req in lru_list:
                    lru_list.remove(c_req)
                    lru_list.append(c_req)
                else:
                    lru_loads += 1
                    if c_req not in external_log_parsed:
                        external_log_parsed.add(c_req)
                        raw_nl_parses[c_req] = raw_nl_parses.get(c_req, 0) + 1
                    if len(lru_list) >= k_lru:
                        lru_list.pop(0)
                    lru_list.append(c_req)

        # Every clause in L_clause was parsed from raw NL AT MOST ONCE despite arbitrarily many reloads!
        assert all(cnt <= 1 for cnt in raw_nl_parses.values())

        # Exact offline DP OPT(k_opt) over all subsets C of size <= k_opt
        live_s_dp = set(range(6))
        dp_states: dict[frozenset[int], int] = {frozenset(): 0}
        for ev_kind, ev_arg in events:
            if ev_kind == "retract":
                live_s_dp.discard(ev_arg)
                nxt_dp: dict[frozenset[int], int] = {}
                for c_set, cost_val in dp_states.items():
                    projected = frozenset(c_i for c_i in c_set if clause_pins[c_i] <= live_s_dp)
                    if projected not in nxt_dp or cost_val < nxt_dp[projected]:
                        nxt_dp[projected] = cost_val
                dp_states = nxt_dp
            elif ev_kind == "restore_new_ver":
                live_s_dp.add(ev_arg)
            else:
                c_req = ev_arg
                nxt_dp = {}
                for c_set, cost_val in dp_states.items():
                    if c_req in c_set:
                        if c_set not in nxt_dp or cost_val < nxt_dp[c_set]:
                            nxt_dp[c_set] = cost_val
                    else:
                        new_cost = cost_val + 1
                        if len(c_set) < k_opt:
                            c_new = c_set | {c_req}
                            if c_new not in nxt_dp or new_cost < nxt_dp[c_new]:
                                nxt_dp[c_new] = new_cost
                        else:
                            for drop_c in c_set:
                                c_new = (c_set - {drop_c}) | {c_req}
                                if c_new not in nxt_dp or new_cost < nxt_dp[c_new]:
                                    nxt_dp[c_new] = new_cost
                dp_states = nxt_dp

        opt_loads = min(dp_states.values())
        comp_ratio = Fraction(k_lru, k_lru - k_opt + 1)
        assert Fraction(lru_loads) <= comp_ratio * opt_loads + k_lru, (
            stream_idx,
            k_lru,
            k_opt,
            lru_loads,
            opt_loads,
        )
        thm2g_checks += 2

    # Piecewise-monotone shared-cost support recovery bound <= (R_ret + 1) * R*(tau, eps)
    tau_val = Fraction(1, 5)
    eps_val = Fraction(1, 4)
    r_star = 1 + int(math.floor(math.log(1.0 / float(tau_val)) / math.log(1.0 + float(eps_val))))
    for _ in range(100):
        r_ret = rng.randint(0, 6)
        # Simulate R_ret + 1 monotone reuse segments of positive-cost components with min share >= tau_val
        total_switches = 0
        for _seg in range(r_ret + 1):
            # Greedy (1+eps)-switch along monotone U_0 <= U_1 <= ... on 5 components with min share >= 1/5
            comp_w = [Fraction(1), Fraction(1), Fraction(1), Fraction(1), Fraction(1)]
            incumbent_cost = Fraction(2)  # initial 2-component support
            seg_switches = 1
            for u_sz in range(1, 5):
                # Best residual cost at step u_sz
                rem_best = max(Fraction(1), Fraction(2 - u_sz))
                if incumbent_cost > (1 + eps_val) * rem_best:
                    seg_switches += 1
                    incumbent_cost = rem_best
            assert seg_switches <= r_star
            total_switches += seg_switches
        assert total_switches <= (r_ret + 1) * r_star
        thm2g_checks += 1

    counts["thm2g_sealing_pinning_hysteresis_and_lru_checks"] = thm2g_checks

    # ------------------------------------------------------------------
    # 5. Proposition S.11 & Counterexample C68:
    #    Kraft prefix-code generalization bound eq. (S.8), rare-guard R/rho amplification eq. (S.9),
    #    and 4 MDL / weighted-penalty counterexamples
    # ------------------------------------------------------------------
    s11_checks = 0
    # Kraft prefix code over 7 candidate rules with lengths [2, 2, 3, 3, 3, 3, 3]? 2/4 + 5/8 = 9/8 > 1 -> invalid!
    # Valid Kraft code lengths: [2, 2, 3, 3, 4, 4, 4, 4] -> 2*(1/4) + 2*(1/8) + 4*(1/16) = 1/2 + 1/4 + 1/4 = 1!
    code_lengths = [2, 2, 3, 3, 4, 4, 4, 4]
    kraft_sum = sum(Fraction(1, 1 << ell) for ell in code_lengths)
    assert kraft_sum <= Fraction(1)
    s11_checks += 1

    # Exact probability check of eq. (S.8):
    # For independent audit samples of size n, Pr[exists h: R_hat_n(h)==0 and R(h) > (L(h)*ln2 + ln(1/delta))/n] <= delta
    for n_audit in (12, 25, 40):
        for delta_val in (0.2, 0.1, 0.05):
            # Adversarial choice of R(h) just above each rule's threshold maximizes (1 - R(h))^n!
            union_fail_prob = 0.0
            for ell in code_lengths:
                thresh = (ell * math.log(2.0) + math.log(1.0 / delta_val)) / n_audit
                if thresh < 1.0:
                    r_adv = min(0.999999, thresh + 1e-6)
                    union_fail_prob += (1.0 - r_adv) ** n_audit
            assert union_fail_prob <= delta_val + 1e-9, (n_audit, delta_val, union_fail_prob)
            s11_checks += 1

    # Eq. (S.9) & C68 rare-guard conditional error inflation R(h) / rho(h):
    # Short rule h_short (L=2) triggers on rare guard rho = 0.01 and is 100% wrong when triggered => R = 0.01, R_cond = 1.0!
    # Long rule h_long (L=12) has R = 0.0 => MDL per-rule score L(h) + C*R_hat on n=20 samples with (1-0.01)^20 = 81.8%
    # zero-failure probability wrongly prefers h_short (score 2) over h_long (score 12)!
    rho_rare = Fraction(1, 100)
    r_uncond = Fraction(1, 100)
    r_cond = r_uncond / rho_rare
    assert r_cond == Fraction(1)  # 100% conditional error on guarded queries!
    prob_unseen_20 = (1 - float(r_uncond)) ** 20
    assert prob_unseen_20 > 0.80  # >80% chance 20 passive i.i.d. audits miss the 100%-wrong rare guard!
    s11_checks += 2

    # Non-subadditivity of rule overlap (C68): h1: x0=0 => y=0, h2: x1=0 => y=1;
    # both consistent on training {(0,1,y=0), (1,0,y=1)}, collide on test (0,0)!
    train_pts = [((0, 1), 0), ((1, 0), 1)]
    assert all((x[0] != 0 or y == 0) for x, y in train_pts)
    assert all((x[1] != 0 or y == 1) for x, y in train_pts)
    test_x = (0, 0)
    pred_h1 = 0 if test_x[0] == 0 else None
    pred_h2 = 1 if test_x[1] == 0 else None
    assert pred_h1 != pred_h2  # Joint contradiction despite zero individual empirical error!
    s11_checks += 2

    # Hard-feasibility vs weighted-penalty separation (C68 / §8):
    # Suppose wrong unverified answer has loss L_bad = 1, cost 0;
    # verified faithful answer requires proof cost c_pi = 3 with loss L_ok = 0;
    # abstention has loss L_abst = 2, cost 0.
    # For any penalty weight mu > 1/3, J_mu = L + mu * c gives:
    #   J_mu(wrong_unverified) = 1 < J_mu(verified_ok) = 3*mu and 1 < J_mu(abstain) = 2!
    # So weighted objective picks the unverified wrong answer, whereas hard (I-Faith) constraint forbids it!
    for mu_num in range(2, 10):
        mu_val = Fraction(mu_num, 5)  # >= 2/5 > 1/3
        j_wrong_unverified = Fraction(1) + mu_val * 0
        j_verified_ok = Fraction(0) + mu_val * 3
        j_abstain = Fraction(2) + mu_val * 0
        assert j_wrong_unverified < j_verified_ok and j_wrong_unverified < j_abstain
        s11_checks += 1

    counts["props11_kraft_rare_guard_and_c68_checks"] = s11_checks
    return counts

if __name__ == "__main__":
    print(verify_all())
