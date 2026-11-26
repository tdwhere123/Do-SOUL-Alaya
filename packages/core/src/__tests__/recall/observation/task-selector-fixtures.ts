import type {
  GroundedObservation, HostSpanCatalog, ScopeCertificate, ScopeExtractionReceipt, ScopeInventoryPin,
  SourceExposureDescriptor, TaskContract
} from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation, computeExtractionCoverageDigest, computeInventoryManifestDigest, issueHostSpanCatalog, requireHostSpan
} from "../../../index.js";

export function makeExp(root_id: string, text: string, deliveryId?: string, label?: string, workspace_id = "ws-plan"): SourceExposureDescriptor {
  return {
    workspace_id,
    root_id,
    source_version: "v1",
    content_digest: `dig-${root_id}`,
    start_byte: 0,
    end_byte: Buffer.byteLength(text, "utf8"),
    text,
    ...(deliveryId !== undefined && label !== undefined ? { delivery_slot: { delivery_id: deliveryId, label } } : {})
  };
}

export function catWith(exp: SourceExposureDescriptor, subs: readonly string[]): HostSpanCatalog {
  return issueHostSpanCatalog(exp, {
    requested_subspans: subs.map((s) => {
      const idx = exp.text.indexOf(s);
      const rel_start = Buffer.byteLength(exp.text.slice(0, idx), "utf8");
      return { rel_start, rel_end: rel_start + Buffer.byteLength(s, "utf8") };
    })
  });
}

export function admitObs(
  cat: HostSpanCatalog,
  id: string,
  sub: string,
  subject_match: GroundedObservation["subject_match"] = "true",
  compatibility_keys: readonly string[] = [],
  task_revision = "rev-plan"
): GroundedObservation {
  const res = admitGroundedObservation(cat, {
    observation_id: id,
    task_revision,
    root_id: cat.exposure.root_id,
    source_version: cat.exposure.source_version,
    content_digest: cat.exposure.content_digest,
    mention_span_id: requireHostSpan(cat, sub).span_id,
    canonical_key: sub,
    compatibility_keys,
    subject_match,
    category_match: "true",
    realization_state: "realized_current",
    temporal_reading: { kind: "undated" }
  });
  if (res.status !== "admitted") throw new Error(res.reason);
  return res.observation;
}

export function contractFor(objective: TaskContract["objective"], scopeKind: "open_corpus" | "frozen_authorized_subset" = "open_corpus"): TaskContract {
  return {
    contract_version: 1,
    task_revision: "rev-plan",
    query_digest: "qd-plan",
    query_tokens: ["pets", "animals"],
    objective,
    subject_requirement: "attributed_match",
    temporal_requirement: { kind: "any" },
    allowed_realization_states: ["realized_current"],
    declared_scope: { domain_id: "dom-plan", scope_kind: scopeKind }
  };
}

export function closedCert(domain_id: string, task_revision: string, exposures: readonly SourceExposureDescriptor[], observations: readonly GroundedObservation[]): ScopeCertificate {
  const pins: ScopeInventoryPin[] = exposures.map((e) => ({
    workspace_id: e.workspace_id,
    root_id: e.root_id,
    source_version: e.source_version,
    content_digest: e.content_digest,
    byte_length: e.end_byte
  }));
  const receipts: ScopeExtractionReceipt[] = exposures.map((e) => ({
    workspace_id: e.workspace_id,
    root_id: e.root_id,
    source_version: e.source_version,
    content_digest: e.content_digest,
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
    conditional_on_extraction: true
  };
}
