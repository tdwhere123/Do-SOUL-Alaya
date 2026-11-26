import type {
  GroundedDifferenceEdge, GroundedEqualityEdge, GroundedObservation, GuardConstraint, HostSpanCatalog,
  PremiseGuardExpr, QualificationTruth, ScopeCertificate, ScopeExtractionReceipt, ScopeInventoryPin,
  SourceExposureDescriptor, TaskContract
} from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation, computeExtractionCoverageDigest, computeInventoryManifestDigest,
  issueHostSpanCatalog, requireHostSpan
} from "../../../index.js";

export function makeExposure(overrides: Partial<SourceExposureDescriptor> & { root_id: string; text: string }): SourceExposureDescriptor {
  return {
    workspace_id: "ws-wp2",
    source_version: "v1",
    content_digest: `dig-${overrides.root_id}-v1`,
    start_byte: 0,
    end_byte: Buffer.byteLength(overrides.text, "utf8"),
    ...overrides
  };
}

export function catalogWithSubs(exp: SourceExposureDescriptor, subs: readonly string[]): HostSpanCatalog {
  return issueHostSpanCatalog(exp, {
    requested_subspans: subs.map((s) => {
      const idx = exp.text.indexOf(s);
      if (idx < 0) throw new Error(`missing substring ${s}`);
      const rel_start = Buffer.byteLength(exp.text.slice(0, idx), "utf8");
      return { rel_start, rel_end: rel_start + Buffer.byteLength(s, "utf8") };
    })
  });
}

export function mustAdmit(
  catalog: HostSpanCatalog,
  id: string,
  sub: string,
  opts: Partial<{
    task_revision: string;
    subject_match: QualificationTruth;
    category_match: QualificationTruth;
    realization_state: GroundedObservation["realization_state"];
    realization_guard: PremiseGuardExpr;
    canonical_key: string;
    temporal_reading: { kind: "undated" } | { kind: "interval"; start_iso: string; end_iso: string; time_sub: string };
    state_value: string;
    effective_at_iso: string;
  }> = {}
): GroundedObservation {
  const tr = opts.temporal_reading;
  const res = admitGroundedObservation(catalog, {
    observation_id: id,
    task_revision: opts.task_revision ?? "rev-1",
    root_id: catalog.exposure.root_id,
    source_version: catalog.exposure.source_version,
    content_digest: catalog.exposure.content_digest,
    mention_span_id: requireHostSpan(catalog, sub).span_id,
    caller_quote: sub,
    canonical_key: opts.canonical_key ?? sub,
    subject_match: opts.subject_match ?? "true",
    category_match: opts.category_match ?? "true",
    realization_state: opts.realization_state ?? "realized_current",
    ...(opts.realization_guard === undefined ? {} : { realization_guard: opts.realization_guard }),
    temporal_reading: tr === undefined || tr.kind === "undated"
      ? { kind: "undated" }
      : { kind: "interval", start_iso: tr.start_iso, end_iso: tr.end_iso, time_span_id: requireHostSpan(catalog, tr.time_sub).span_id },
    ...(opts.state_value === undefined ? {} : { state_value: opts.state_value }),
    ...(opts.effective_at_iso === undefined ? {} : { effective_at_iso: opts.effective_at_iso })
  });
  if (res.status !== "admitted") throw new Error(`unexpected rejection: ${res.reason}`);
  return res.observation;
}

export function makeClosedCert(
  domain_id: string,
  task_revision: string,
  exposures: readonly SourceExposureDescriptor[],
  observations: readonly GroundedObservation[],
  overwrite_window_closed?: { checked_through_iso: string; task_revision: string }
): Extract<ScopeCertificate, { status: "exhausted_under_contract" }> {
  const pins: ScopeInventoryPin[] = exposures.map((e) => ({
    workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest, byte_length: e.end_byte
  }));
  const receipts: ScopeExtractionReceipt[] = exposures.map((e) => ({
    workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest,
    covered_intervals: [[e.start_byte, e.end_byte]],
    observation_ids: observations.filter((o) => o.workspace_id === e.workspace_id && o.root_id === e.root_id).map((o) => o.observation_id)
  }));
  return {
    status: "exhausted_under_contract",
    domain_id,
    task_revision,
    manifest_digest: computeInventoryManifestDigest(pins),
    inventory_pins: pins,
    observed_coverage_digest: computeExtractionCoverageDigest(receipts),
    extraction_receipts: receipts,
    closure_basis: "complete_authorized_inventory",
    conditional_on_extraction: true,
    ...(overwrite_window_closed === undefined ? {} : { overwrite_window_closed })
  };
}

export function baseContract(overrides: Partial<TaskContract> = {}): TaskContract {
  return {
    contract_version: 1,
    task_revision: "rev-1",
    query_digest: "q-digest",
    objective: { kind: "exact_count" },
    subject_requirement: "attributed_match",
    temporal_requirement: { kind: "any" },
    allowed_realization_states: ["realized_current", "realized_historical"],
    declared_scope: { domain_id: "dom-1", scope_kind: "frozen_authorized_subset" },
    ...overrides
  };
}

export function priorGuard(expr: PremiseGuardExpr, ref = "prior-1"): GuardConstraint {
  return { expr, provenance: { kind: "contract_prior", basis_ref: ref } };
}

function evalBruteExpr(expr: PremiseGuardExpr, env: Record<string, boolean>): boolean {
  switch (expr.op) {
    case "const": return expr.value;
    case "var": return env[expr.var_id] ?? false;
    case "not": return !evalBruteExpr(expr.arg, env);
    case "and": return expr.args.every((a) => evalBruteExpr(a, env));
    case "or": return expr.args.some((a) => evalBruteExpr(a, env));
  }
}

export function bruteForceCountOracle(
  vars: readonly string[],
  constraints: readonly GuardConstraint[],
  observations: readonly GroundedObservation[],
  eqEdges: readonly GroundedEqualityEdge[],
  diffEdges: readonly GroundedDifferenceEdge[]
): Set<number> {
  const counts = new Set<number>();
  const total = 1 << vars.length;
  for (let mask = 0; mask < total; mask += 1) {
    const env: Record<string, boolean> = {};
    vars.forEach((v, idx) => { env[v] = ((mask >> idx) & 1) === 1; });
    if (!constraints.every((c) => evalBruteExpr(c.expr, env))) continue;
    const activeEq = eqEdges.filter((e) => e.guard === undefined || evalBruteExpr(e.guard, env));
    const activeDiff = diffEdges.filter((d) => d.guard === undefined || evalBruteExpr(d.guard, env));
    const qual = observations.filter((o) => {
      const s = typeof o.subject_match === "string" ? o.subject_match === "true" : evalBruteExpr(o.subject_match.guard, env);
      const c = typeof o.category_match === "string" ? o.category_match === "true" : evalBruteExpr(o.category_match.guard, env);
      const r = o.realization_guard ? evalBruteExpr(o.realization_guard, env) : o.realization_state === "realized_current";
      return s && c && r;
    });
    const parent = new Map(qual.map((o) => [o.observation_id, o.observation_id]));
    const find = (x: string): string => (parent.get(x) === x ? x : find(parent.get(x)!));
    for (const e of activeEq) {
      if (parent.has(e.left_observation_id) && parent.has(e.right_observation_id)) {
        const a = find(e.left_observation_id);
        const b = find(e.right_observation_id);
        if (a !== b) parent.set(b, a);
      }
    }
    if (activeDiff.some((d) => parent.has(d.left_observation_id) && parent.has(d.right_observation_id) && find(d.left_observation_id) === find(d.right_observation_id))) {
      continue;
    }
    const compIds = [...new Set(qual.map((o) => find(o.observation_id)))];
    const diffPairs = new Set(activeDiff.filter((d) => parent.has(d.left_observation_id) && parent.has(d.right_observation_id)).map((d) => {
      const a = find(d.left_observation_id);
      const b = find(d.right_observation_id);
      return a < b ? `${a}:${b}` : `${b}:${a}`;
    }));
    const assignPart = (idx: number, blocks: string[][]): void => {
      if (idx === compIds.length) {
        counts.add(blocks.length);
        return;
      }
      const id = compIds[idx]!;
      for (const blk of blocks) {
        if (blk.every((m) => !diffPairs.has(m < id ? `${m}:${id}` : `${id}:${m}`))) {
          blk.push(id);
          assignPart(idx + 1, blocks);
          blk.pop();
        }
      }
      blocks.push([id]);
      assignPart(idx + 1, blocks);
      blocks.pop();
    };
    assignPart(0, []);
  }
  return counts;
}
