import {
  MultimodalEvidenceBundleSchema,
  OutOfTreeExplorationSafetyInputSchema,
  SourceExposureDescriptorSchema,
  TypedEvidenceLocatorSchema,
  type GroundedObservation,
  type HostSpanCatalog,
  type MultimodalBundleItem,
  type MultimodalEvidenceBundle,
  type OutOfTreeExplorationSafetyInput,
  type ScopeCertificate,
  type ScopeExtractionReceipt,
  type ScopeInventoryPin,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge,
  admitGroundedEqualityEdge,
  admitGroundedObservation,
  computeExtractionCoverageDigest,
  computeInventoryManifestDigest,
  issueHostSpanCatalog,
  requireHostSpan,
  verifyMultimodalBundleSufficiency,
  verifyOutOfTreeExplorationSafety
} from "../../../index.js";
function makeCatalog(rootId: string, text: string, subs: readonly string[]): HostSpanCatalog {
  const exposure: SourceExposureDescriptor = {
    workspace_id: "ws-wp4",
    root_id: rootId,
    source_version: "v1",
    content_digest: `dig-${rootId}`,
    start_byte: 0,
    end_byte: Buffer.byteLength(text, "utf8"),
    text
  };
  return issueHostSpanCatalog(exposure, {
    requested_subspans: subs.map((s) => {
      const idx = text.indexOf(s);
      const rel_start = Buffer.byteLength(text.slice(0, idx), "utf8");
      return { rel_start, rel_end: rel_start + Buffer.byteLength(s, "utf8") };
    })
  });
}
function admitObs(cat: HostSpanCatalog, id: string, sub: string, key: string): GroundedObservation {
  const res = admitGroundedObservation(cat, {
    observation_id: id, task_revision: "rev-wp4",
    root_id: cat.exposure.root_id, source_version: cat.exposure.source_version, content_digest: cat.exposure.content_digest,
    mention_span_id: requireHostSpan(cat, sub).span_id, caller_quote: sub, canonical_key: key,
    subject_match: "true", category_match: "true", realization_state: "realized_current",
    temporal_reading: { kind: "undated" }
  });
  if (res.status !== "admitted") throw new Error(`admit failed: ${res.reason}`);
  return res.observation;
}
function makeClosedScope(exps: readonly SourceExposureDescriptor[], obs: readonly GroundedObservation[]): ScopeCertificate {
  const pins: ScopeInventoryPin[] = exps.map((e) => ({
    workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest, byte_length: e.end_byte
  }));
  const receipts: ScopeExtractionReceipt[] = exps.map((e) => ({
    workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest,
    covered_intervals: [[e.start_byte, e.end_byte]],
    observation_ids: obs.filter((o) => o.root_id === e.root_id).map((o) => o.observation_id)
  }));
  return {
    status: "exhausted_under_contract",
    domain_id: "dom-wp4",
    task_revision: "rev-wp4",
    manifest_digest: computeInventoryManifestDigest(pins),
    inventory_pins: pins,
    observed_coverage_digest: computeExtractionCoverageDigest(receipts),
    extraction_receipts: receipts,
    closure_basis: "complete_authorized_inventory",
    conditional_on_extraction: true
  };
}
function buildIsomorphicGraph() {
  const cat1 = makeCatalog("root-a", "Alice owns dog Milo and Milo runs. ", ["dog Milo", "Milo"]);
  const cat2 = makeCatalog("root-b", "Alice owns cat Luna and bird Kiwi.", ["cat Luna", "bird Kiwi"]);
  const o1 = admitObs(cat1, "obs-1", "dog Milo", "milo");
  const o1Alias = admitObs(cat1, "obs-1b", "Milo", "milo");
  const o2 = admitObs(cat2, "obs-2", "cat Luna", "luna");
  const o3 = admitObs(cat2, "obs-3", "bird Kiwi", "kiwi");
  const obs = [o1, o1Alias, o2, o3];
  const eq = [admitGroundedEqualityEdge({
    edge_id: "eq-milo", left_observation_id: "obs-1", right_observation_id: "obs-1b",
    supporting_spans: [requireHostSpan(cat1, "dog Milo"), requireHostSpan(cat1, "Milo")],
    epistemic_status: "structural_exact"
  }, obs, [cat1, cat2])];
  const diff = [
    admitGroundedDifferenceEdge({ edge_id: "d-12", left_observation_id: "obs-1", right_observation_id: "obs-2", supporting_spans: [requireHostSpan(cat1, "dog Milo"), requireHostSpan(cat2, "cat Luna")], epistemic_status: "structural_exact" }, obs, [cat1, cat2]),
    admitGroundedDifferenceEdge({ edge_id: "d-13", left_observation_id: "obs-1", right_observation_id: "obs-3", supporting_spans: [requireHostSpan(cat1, "dog Milo"), requireHostSpan(cat2, "bird Kiwi")], epistemic_status: "structural_exact" }, obs, [cat1, cat2]),
    admitGroundedDifferenceEdge({ edge_id: "d-23", left_observation_id: "obs-2", right_observation_id: "obs-3", supporting_spans: [requireHostSpan(cat2, "cat Luna"), requireHostSpan(cat2, "bird Kiwi")], epistemic_status: "structural_exact" }, obs, [cat1, cat2])
  ];
  const exps = [cat1.exposure, cat2.exposure];
  const contract: TaskContract = {
    contract_version: 1, task_revision: "rev-wp4", query_digest: "q-pets",
    objective: { kind: "exact_count" }, subject_requirement: "any",
    temporal_requirement: { kind: "any" }, allowed_realization_states: ["realized_current"],
    declared_scope: {
      domain_id: "dom-wp4", scope_kind: "frozen_authorized_subset",
      authorized_inventory_pins: exps.map((e) => ({ workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest, byte_length: e.end_byte }))
    }
  };
  return { contract, obs, eq, diff, exps, scope: makeClosedScope(exps, obs) };
}
describe("WP4a multimodal contracts, isomorphic simulation & safety verifier", () => {
  it("validates half-open typed locators and multi-crop same-root bundles", () => {
    expect(TypedEvidenceLocatorSchema.safeParse({
      modality: "image_crop", x_start: 10, x_end: 20, y_start: 5, y_end: 15, image_width: 100, image_height: 100, resolution_scale_permille: 1000
    }).success).toBe(true);
    expect(TypedEvidenceLocatorSchema.safeParse({
      modality: "image_crop", x_start: 10, x_end: 120, y_start: 5, y_end: 15, image_width: 100, image_height: 100, resolution_scale_permille: 1000
    }).success).toBe(false);
    expect(TypedEvidenceLocatorSchema.safeParse({
      modality: "video_segment", start_frame: 1, end_frame: 3, total_frames: 5, clock_rate_hz: 30, reference_closure_frames: [0, 1, 2, 4]
    }).success).toBe(true);
    expect(TypedEvidenceLocatorSchema.safeParse({
      modality: "video_segment", start_frame: 1, end_frame: 3, total_frames: 5, clock_rate_hz: 30, reference_closure_frames: [0, 2, 4]
    }).success).toBe(false);
    expect(TypedEvidenceLocatorSchema.safeParse({
      modality: "video_segment", start_frame: 1, end_frame: 3, total_frames: 5, clock_rate_hz: 30, reference_closure_frames: [0, 2, 1, 4]
    }).success).toBe(false);
    expect(SourceExposureDescriptorSchema.safeParse({
      workspace_id: "ws-1", root_id: "img-1", source_version: "v1", content_digest: "d1",
      start_byte: 0, end_byte: 4, text: "crop",
      locator: { modality: "image_crop", x_start: 0, x_end: 10, y_start: 0, y_end: 10, image_width: 20, image_height: 20, resolution_scale_permille: 1000 }
    }).success).toBe(true);
    const multiCrop = MultimodalEvidenceBundleSchema.safeParse({
      bundle_id: "b-multi", workspace_id: "ws-wp4",
      items: [
        { item_id: "c1", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-2"], locator: { modality: "image_crop", x_start: 0, x_end: 40, y_start: 0, y_end: 40, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } },
        { item_id: "c2", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-3"], locator: { modality: "image_crop", x_start: 100, x_end: 150, y_start: 100, y_end: 150, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } }
      ]
    });
    expect(multiCrop.success).toBe(true);
  });
  it("produces identical [3,3] certified_complete across text, image_crop, and video_segment, including raw fallback", () => {
    const g = buildIsomorphicGraph();
    const textBundle: MultimodalBundleItem[] = [
      { item_id: "t1", root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", projection_fidelity: "lossless_exact", observation_ids: ["obs-1", "obs-1b"], locator: { modality: "text_utf8_span", start_byte: 0, end_byte: g.exps[0]!.end_byte } },
      { item_id: "t2", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-2", "obs-3"], locator: { modality: "text_utf8_span", start_byte: 0, end_byte: g.exps[1]!.end_byte } }
    ];
    const imageBundle: MultimodalBundleItem[] = [
      { item_id: "i1", root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", projection_fidelity: "lossless_exact", observation_ids: ["obs-1", "obs-1b"], locator: { modality: "image_crop", x_start: 0, x_end: 50, y_start: 0, y_end: 50, image_width: 50, image_height: 50, resolution_scale_permille: 1000 } },
      { item_id: "i2", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossy_with_raw_fallback", observation_ids: ["obs-2"], locator: { modality: "image_crop", x_start: 0, x_end: 200, y_start: 0, y_end: 100, image_width: 200, image_height: 200, resolution_scale_permille: 500 }, raw_fallback_locator: { modality: "image_crop", x_start: 0, x_end: 200, y_start: 0, y_end: 100, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } },
      { item_id: "i3", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-3"], locator: { modality: "image_crop", x_start: 0, x_end: 200, y_start: 100, y_end: 200, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } }
    ];
    const gopEdges: readonly (readonly [number, number])[] = [[0, 4], [0, 2], [4, 2], [0, 1], [2, 1], [2, 3], [4, 3]];
    const videoBundle: MultimodalEvidenceBundle = {
      bundle_id: "b-video", workspace_id: "ws-wp4",
      pinned_sources: [
        { root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", expected_clock_rate_hz: 30, expected_total_frames: 5, required_reference_edges: gopEdges },
        { root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", expected_clock_rate_hz: 30, expected_total_frames: 5, required_reference_edges: gopEdges }
      ],
      items: [
        { item_id: "v1", root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", projection_fidelity: "lossless_exact", observation_ids: ["obs-1", "obs-1b"], delivered_decode_frames: [0, 1, 2, 4], locator: { modality: "video_segment", start_frame: 0, end_frame: 3, total_frames: 5, clock_rate_hz: 30, reference_closure_frames: [0, 1, 2, 4], gop_id: "gop-0" } },
        { item_id: "v1-tail", root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", projection_fidelity: "lossless_exact", observation_ids: [], delivered_decode_frames: [0, 2, 3, 4], locator: { modality: "video_segment", start_frame: 3, end_frame: 5, total_frames: 5, clock_rate_hz: 30, reference_closure_frames: [0, 2, 3, 4], gop_id: "gop-0" } },
        { item_id: "v2", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-2", "obs-3"], delivered_decode_frames: [0, 1, 2, 4], locator: { modality: "video_segment", start_frame: 0, end_frame: 3, total_frames: 5, clock_rate_hz: 30, reference_closure_frames: [0, 1, 2, 4], gop_id: "gop-0" } },
        { item_id: "v2-tail", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: [], delivered_decode_frames: [0, 2, 3, 4], locator: { modality: "video_segment", start_frame: 3, end_frame: 5, total_frames: 5, clock_rate_hz: 30, reference_closure_frames: [0, 2, 3, 4], gop_id: "gop-0" } }
      ]
    };
    const imgPins = [
      { root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", expected_image_width: 50, expected_image_height: 50 },
      { root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", expected_image_width: 200, expected_image_height: 200 }
    ];
    for (const bundle of [
      { bundle_id: "b-text", workspace_id: "ws-wp4", items: textBundle },
      { bundle_id: "b-img", workspace_id: "ws-wp4", pinned_sources: imgPins, items: imageBundle },
      videoBundle
    ]) {
      const res = verifyMultimodalBundleSufficiency({
        contract: g.contract, bundle, observations: g.obs, equality_edges: g.eq,
        difference_edges: g.diff, scope_certificate: g.scope, exposures: g.exps
      });
      expect(res.invalidation_reasons).toEqual([]);
      expect(res.reduction.semantic_status).toBe("certified_complete");
      expect(res.reduction.observed_count_bounds).toMatchObject({ min: 3, max: 3 });
      expect(res.reduction.task_answer_bounds).toEqual({ min: 3, max: 3, singleton_answer: 3 });
    }
  });
  it("revokes 100% of certificates on crop truncation, resolution drop, lossy projection, clock skew, and broken video closure", () => {
    const g = buildIsomorphicGraph();
    const gopEdges: readonly (readonly [number, number])[] = [[0, 4], [0, 2], [4, 2], [0, 1], [2, 1], [2, 3], [4, 3]];
    const wider = verifyMultimodalBundleSufficiency({
      contract: g.contract, observations: g.obs, equality_edges: g.eq, difference_edges: g.diff, scope_certificate: g.scope, exposures: g.exps,
      observation_requirements: [{ observation_id: "obs-3", required_locator: { modality: "image_crop", x_start: 10, x_end: 100, y_start: 10, y_end: 100, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } }],
      bundle: {
        bundle_id: "b-wider", workspace_id: "ws-wp4",
        pinned_sources: [
          { root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", expected_image_width: 50, expected_image_height: 50 },
          { root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", expected_image_width: 200, expected_image_height: 200 }
        ],
        items: [
          { item_id: "i1", root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", projection_fidelity: "lossless_exact", observation_ids: ["obs-1", "obs-1b"], locator: { modality: "image_crop", x_start: 0, x_end: 50, y_start: 0, y_end: 50, image_width: 50, image_height: 50, resolution_scale_permille: 1000 } },
          { item_id: "i2", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-2"], locator: { modality: "image_crop", x_start: 0, x_end: 40, y_start: 0, y_end: 40, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } },
          { item_id: "i3", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-3"], locator: { modality: "image_crop", x_start: 0, x_end: 200, y_start: 0, y_end: 200, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } }
        ]
      }
    });
    expect(wider.invalidation_reasons).toEqual([]);
    expect(wider.reduction.semantic_status).toBe("certified_complete");
    expect(wider.reduction.task_answer_bounds).toEqual({ min: 3, max: 3, singleton_answer: 3 });
    const trunc = verifyMultimodalBundleSufficiency({
      contract: g.contract, observations: g.obs, equality_edges: g.eq, difference_edges: g.diff, scope_certificate: g.scope, exposures: g.exps,
      observation_requirements: [{ observation_id: "obs-3", required_locator: { modality: "image_crop", x_start: 10, x_end: 100, y_start: 10, y_end: 100, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } }],
      bundle: {
        bundle_id: "b-trunc", workspace_id: "ws-wp4",
        items: [
          { item_id: "i1", root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", projection_fidelity: "lossless_exact", observation_ids: ["obs-1", "obs-1b"], locator: { modality: "image_crop", x_start: 0, x_end: 50, y_start: 0, y_end: 50, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } },
          { item_id: "i2", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-2"], locator: { modality: "image_crop", x_start: 0, x_end: 40, y_start: 0, y_end: 40, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } },
          { item_id: "i3", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-3"], locator: { modality: "image_crop", x_start: 10, x_end: 99, y_start: 10, y_end: 100, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } }
        ]
      }
    });
    expect(trunc.reduction.semantic_status).toBe("partial_with_bounds");
    expect(trunc.reduction.task_answer_bounds.singleton_answer).toBeUndefined();
    expect(trunc.invalidation_reasons).toContain("scope_invalidated:crop_truncated");
    const resDrop = verifyMultimodalBundleSufficiency({
      contract: g.contract, observations: g.obs, equality_edges: g.eq, difference_edges: g.diff, scope_certificate: g.scope, exposures: g.exps,
      observation_requirements: [{ observation_id: "obs-3", required_min_scale_permille: 1000 }],
      bundle: {
        bundle_id: "b-res", workspace_id: "ws-wp4",
        items: [
          { item_id: "i1", root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", projection_fidelity: "lossless_exact", observation_ids: ["obs-1", "obs-1b"], locator: { modality: "image_crop", x_start: 0, x_end: 50, y_start: 0, y_end: 50, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } },
          { item_id: "i2", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-2"], locator: { modality: "image_crop", x_start: 0, x_end: 40, y_start: 0, y_end: 40, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } },
          { item_id: "i3", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-3"], locator: { modality: "image_crop", x_start: 100, x_end: 150, y_start: 100, y_end: 150, image_width: 200, image_height: 200, resolution_scale_permille: 500 } }
        ]
      }
    });
    expect(resDrop.reduction.semantic_status).toBe("partial_with_bounds");
    expect(resDrop.invalidation_reasons).toContain("scope_invalidated:resolution_degraded");
    const lossy = verifyMultimodalBundleSufficiency({
      contract: g.contract, observations: g.obs, equality_edges: g.eq, difference_edges: g.diff, scope_certificate: g.scope, exposures: g.exps,
      bundle: {
        bundle_id: "b-lossy", workspace_id: "ws-wp4",
        items: [
          { item_id: "i1", root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", projection_fidelity: "lossless_exact", observation_ids: ["obs-1", "obs-1b"], locator: { modality: "image_crop", x_start: 0, x_end: 50, y_start: 0, y_end: 50, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } },
          { item_id: "i2", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossy_irreversible", observation_ids: ["obs-2", "obs-3"], locator: { modality: "image_crop", x_start: 0, x_end: 200, y_start: 0, y_end: 200, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } }
        ]
      }
    });
    expect(lossy.reduction.semantic_status).toBe("partial_with_bounds");
    expect(lossy.invalidation_reasons).toContain("scope_invalidated:lossy_projection_without_fallback");
    for (const badVideo of [
      { clock: 24, closure: [0, 1, 2, 4], delivered: [0, 1, 2, 4] },
      { clock: 30, closure: [0, 1, 2], delivered: [0, 1, 2, 4] },
      { clock: 30, closure: [0, 1, 2, 4], delivered: [1, 2, 4] }
    ]) {
      const vidFail = verifyMultimodalBundleSufficiency({
        contract: g.contract, observations: g.obs, equality_edges: g.eq, difference_edges: g.diff, scope_certificate: g.scope, exposures: g.exps,
        bundle: {
          bundle_id: "b-vid-bad", workspace_id: "ws-wp4",
          pinned_sources: [
            { root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", expected_clock_rate_hz: 30, required_reference_edges: gopEdges },
            { root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", expected_clock_rate_hz: 30, required_reference_edges: gopEdges }
          ],
          items: [
            { item_id: "v1", root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", projection_fidelity: "lossless_exact", observation_ids: ["obs-1", "obs-1b"], delivered_decode_frames: badVideo.delivered, locator: { modality: "video_segment", start_frame: 1, end_frame: 2, total_frames: 5, clock_rate_hz: badVideo.clock, reference_closure_frames: badVideo.closure } },
            { item_id: "v2", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-2", "obs-3"], delivered_decode_frames: [0, 2, 3, 4], locator: { modality: "video_segment", start_frame: 3, end_frame: 4, total_frames: 5, clock_rate_hz: 30, reference_closure_frames: [0, 2, 3, 4] } }
          ]
        }
      });
      expect(vidFail.reduction.semantic_status).toBe("partial_with_bounds");
      expect(vidFail.reduction.scope_status).toBe("open");
      expect(vidFail.reduction.certificate_assumptions).not.toContain("scope_status:exhausted_under_contract");
      expect(vidFail.invalidation_reasons).toContain("scope_invalidated:clock_or_reference_closure_broken");
    }
    const expA = g.exps[0]!;
    const singleRootContract: TaskContract = {
      ...g.contract,
      declared_scope: {
        domain_id: "dom-wp4", scope_kind: "frozen_authorized_subset",
        authorized_inventory_pins: [{ workspace_id: expA.workspace_id, root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest, byte_length: expA.end_byte }]
      }
    };
    const tinyCorner = verifyMultimodalBundleSufficiency({
      contract: singleRootContract, observations: [], scope_certificate: makeClosedScope([expA], []), exposures: [expA],
      bundle: {
        bundle_id: "b-corner", workspace_id: "ws-wp4",
        items: [{ item_id: "c1", root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest, projection_fidelity: "lossless_exact", observation_ids: [], locator: { modality: "image_crop", x_start: 0, x_end: 1, y_start: 0, y_end: 1, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } }]
      }
    });
    expect(tinyCorner.reduction.scope_status).toBe("open");
    expect(tinyCorner.reduction.semantic_status).toBe("partial_with_bounds");
    expect(tinyCorner.reduction.task_answer_bounds.singleton_answer).toBeUndefined();
    const bypasses: MultimodalEvidenceBundle[] = [
      {
        bundle_id: "b-clock-override", workspace_id: "ws-wp4",
        pinned_sources: [{ root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", expected_clock_rate_hz: 30, required_reference_edges: gopEdges }],
        items: [
          { item_id: "v1", root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", projection_fidelity: "lossless_exact", expected_clock_rate_hz: 24, observation_ids: ["obs-1", "obs-1b"], delivered_decode_frames: [0, 1, 2, 4], locator: { modality: "video_segment", start_frame: 1, end_frame: 2, total_frames: 5, clock_rate_hz: 24, reference_closure_frames: [0, 1, 2, 4] } }
        ]
      },
      {
        bundle_id: "b-omitted-decode", workspace_id: "ws-wp4",
        pinned_sources: [{ root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", expected_clock_rate_hz: 30, required_reference_edges: gopEdges }],
        items: [
          { item_id: "v1", root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", projection_fidelity: "lossless_exact", observation_ids: ["obs-1", "obs-1b"], locator: { modality: "video_segment", start_frame: 1, end_frame: 2, total_frames: 5, clock_rate_hz: 30, reference_closure_frames: [0, 1, 2, 4] } }
        ]
      }
    ];
    for (const b of bypasses) {
      const r = verifyMultimodalBundleSufficiency({ contract: g.contract, observations: g.obs, equality_edges: g.eq, difference_edges: g.diff, scope_certificate: g.scope, exposures: g.exps, bundle: b });
      expect(r.reduction.scope_status).toBe("open");
      expect(r.invalidation_reasons).toContain("scope_invalidated:clock_or_reference_closure_broken");
    }
    const targetScaleDrop = verifyMultimodalBundleSufficiency({
      contract: g.contract, observations: g.obs, equality_edges: g.eq, difference_edges: g.diff, scope_certificate: g.scope, exposures: g.exps,
      observation_requirements: [{ observation_id: "obs-3", required_locator: { modality: "image_crop", x_start: 0, x_end: 200, y_start: 100, y_end: 200, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } }],
      bundle: {
        bundle_id: "b-target-scale", workspace_id: "ws-wp4",
        items: [
          { item_id: "i1", root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", projection_fidelity: "lossless_exact", observation_ids: ["obs-1", "obs-1b"], locator: { modality: "image_crop", x_start: 0, x_end: 50, y_start: 0, y_end: 50, image_width: 50, image_height: 50, resolution_scale_permille: 1000 } },
          { item_id: "i2", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-2"], locator: { modality: "image_crop", x_start: 0, x_end: 200, y_start: 0, y_end: 100, image_width: 200, image_height: 200, resolution_scale_permille: 1000 } },
          { item_id: "i3", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-3"], locator: { modality: "image_crop", x_start: 0, x_end: 200, y_start: 100, y_end: 200, image_width: 200, image_height: 200, resolution_scale_permille: 500 } }
        ]
      }
    });
    expect(targetScaleDrop.invalidation_reasons).toContain("scope_invalidated:resolution_degraded");
    expect(targetScaleDrop.reduction.scope_status).toBe("open");
    const shortText = verifyMultimodalBundleSufficiency({
      contract: g.contract, observations: g.obs, equality_edges: g.eq, difference_edges: g.diff, scope_certificate: g.scope, exposures: g.exps,
      bundle: {
        bundle_id: "b-short-text", workspace_id: "ws-wp4",
        items: [
          { item_id: "t1", root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", projection_fidelity: "lossless_exact", observation_ids: ["obs-1", "obs-1b"], locator: { modality: "text_utf8_span", start_byte: 0, end_byte: 5 } },
          { item_id: "t2", root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", projection_fidelity: "lossless_exact", observation_ids: ["obs-2", "obs-3"], locator: { modality: "text_utf8_span", start_byte: 0, end_byte: g.exps[1]!.end_byte } }
        ]
      }
    });
    expect(shortText.recoverable_observation_ids).toEqual(["obs-2", "obs-3"]);
    expect(shortText.unrecoverable_observation_ids).toEqual(["obs-1", "obs-1b"]);
    expect(shortText.invalidation_reasons).toContain("scope_invalidated:uncovered_observations");
    expect(shortText.reduction.scope_status).toBe("open");
    expect(shortText.reduction.certificate_assumptions).not.toContain("scope_status:exhausted_under_contract");
  });
  it("verifies Theorem 7(3) out-of-tree exploration safety and catches every §7.2 Row 4 ablation", () => {
    const safeInput: OutOfTreeExplorationSafetyInput = {
      budget_B: [100, 10],
      spent_W_t: [20, 2],
      remaining_horizon_h: 4,
      backup_tree_depth_d_t: 3,
      backup_tree_supremum_H_t: [50, 5],
      backup_tree: { root_id: "n1", nodes: [{ node_id: "n1", step_cost: [10, 1], child_ids: ["l1"] }], leaves: [{ leaf_id: "l1", terminal_cost: [5, 1] }] },
      exploration_outcomes: [
        {
          outcome_id: "y1",
          step_cost_delta: [25, 2],
          belief_shrunk_only: true,
          paid_set_monotone: true,
          backup_actions_preserved: true,
          terminal_payloads_preserved: true,
          node_checks: [{ node_id: "n1", action_still_available: true, outcomes_subset_of_prior: true, prior_step_cost: [10, 1], post_step_cost: [10, 1] }],
          leaf_checks: [{ leaf_id: "l1", payload_still_admissible: true, prior_terminal_cost: [5, 1], post_terminal_cost: [5, 1] }]
        }
      ]
    };
    expect(OutOfTreeExplorationSafetyInputSchema.safeParse(safeInput).success).toBe(true);
    expect(verifyOutOfTreeExplorationSafety(safeInput)).toMatchObject({ safe: true, violation_codes: [], max_step_cost_delta: [25, 2], reserved_total: [95, 9] });
    const ablations: ReadonlyArray<[OutOfTreeExplorationSafetyInput, string]> = [
      [{ ...safeInput, backup_tree_depth_d_t: 4 }, "exploration_unsafe:depth_headroom_insufficient"],
      [{ ...safeInput, backup_tree_supremum_H_t: [60, 5] }, "exploration_unsafe:budget_reservation_exceeded"],
      [{ ...safeInput, exploration_outcomes: [{ ...safeInput.exploration_outcomes[0]!, belief_shrunk_only: false }] }, "exploration_unsafe:belief_not_shrunk_only"],
      [{ ...safeInput, exploration_outcomes: [{ ...safeInput.exploration_outcomes[0]!, paid_set_monotone: false }] }, "exploration_unsafe:paid_set_not_monotone"],
      [{ ...safeInput, exploration_outcomes: [{ ...safeInput.exploration_outcomes[0]!, backup_actions_preserved: false }] }, "exploration_unsafe:backup_actions_not_preserved"],
      [{ ...safeInput, exploration_outcomes: [{ ...safeInput.exploration_outcomes[0]!, terminal_payloads_preserved: false }] }, "exploration_unsafe:terminal_payloads_not_preserved"],
      [{ ...safeInput, exploration_outcomes: [{ ...safeInput.exploration_outcomes[0]!, node_checks: [{ node_id: "n1", action_still_available: true, outcomes_subset_of_prior: true, prior_step_cost: [10, 1], post_step_cost: [11, 1] }] }] }, "exploration_unsafe:backup_step_cost_increased"],
      [{ ...safeInput, exploration_outcomes: [{ ...safeInput.exploration_outcomes[0]!, leaf_checks: [{ leaf_id: "l1", payload_still_admissible: true, prior_terminal_cost: [5, 1], post_terminal_cost: [5, 2] }] }] }, "exploration_unsafe:terminal_cost_increased"]
    ];
    for (const [bad, expectedCode] of ablations) {
      const res = verifyOutOfTreeExplorationSafety(bad);
      expect(res.safe).toBe(false);
      expect(res.violation_codes).toContain(expectedCode);
    }
    const noCostWitness = verifyOutOfTreeExplorationSafety({
      ...safeInput,
      exploration_outcomes: [{
        outcome_id: "y1", step_cost_delta: [25, 2],
        belief_shrunk_only: true, paid_set_monotone: true, backup_actions_preserved: true, terminal_payloads_preserved: true
      }]
    });
    expect(noCostWitness.safe).toBe(false);
    expect(noCostWitness.violation_codes).toContain("exploration_unsafe:backup_step_cost_increased");
    expect(noCostWitness.violation_codes).toContain("exploration_unsafe:terminal_cost_increased");
    const zeroDeltaWitnessed = verifyOutOfTreeExplorationSafety({
      ...safeInput,
      exploration_outcomes: [{ ...safeInput.exploration_outcomes[0]!, step_cost_delta: [0, 0], post_spent_W: [20, 2] }]
    });
    expect(zeroDeltaWitnessed.safe).toBe(true);
    const boolWitness = verifyOutOfTreeExplorationSafety({
      ...safeInput,
      exploration_outcomes: [{
        outcome_id: "y1", step_cost_delta: [0, 0],
        belief_shrunk_only: true, paid_set_monotone: true, backup_actions_preserved: true, terminal_payloads_preserved: true,
        step_costs_non_increasing: true, terminal_costs_non_increasing: true
      }]
    });
    expect(boolWitness.safe).toBe(false);
    expect(boolWitness.violation_codes).toContain("exploration_unsafe:backup_step_cost_increased");
    expect(boolWitness.violation_codes).toContain("exploration_unsafe:terminal_cost_increased");
    const postSpentMismatch = verifyOutOfTreeExplorationSafety({
      ...safeInput,
      exploration_outcomes: [{ ...safeInput.exploration_outcomes[0]!, post_spent_W: [20, 99] }]
    });
    expect(postSpentMismatch.safe).toBe(false);
    expect(postSpentMismatch.violation_codes).toContain("exploration_unsafe:step_cost_balance_mismatch");
    expect(verifyOutOfTreeExplorationSafety({ budget_B: safeInput.budget_B, spent_W_t: safeInput.spent_W_t, remaining_horizon_h: safeInput.remaining_horizon_h, backup_tree_depth_d_t: safeInput.backup_tree_depth_d_t, backup_tree_supremum_H_t: safeInput.backup_tree_supremum_H_t, exploration_outcomes: safeInput.exploration_outcomes }).violation_codes).toContain("exploration_unsafe:backup_tree_unverified");
    const omitLeaf = verifyOutOfTreeExplorationSafety({
      ...safeInput,
      backup_tree: { root_id: "n1", nodes: [{ node_id: "n1", step_cost: [10, 1], child_ids: ["l1", "l2"] }], leaves: [{ leaf_id: "l1", terminal_cost: [5, 1] }, { leaf_id: "l2", terminal_cost: [5, 1] }] }
    });
    expect(omitLeaf.violation_codes).toContain("exploration_unsafe:backup_tree_unverified");
    const slack = verifyOutOfTreeExplorationSafety({
      budget_B: [0], spent_W_t: [0], remaining_horizon_h: 1, backup_tree_depth_d_t: 0, backup_tree_supremum_H_t: [0],
      backup_tree: { root_id: "l1", nodes: [], leaves: [{ leaf_id: "l1", terminal_cost: [0] }] },
      exploration_outcomes: [{ outcome_id: "y1", step_cost_delta: [0], belief_shrunk_only: true, paid_set_monotone: true, backup_actions_preserved: true, terminal_payloads_preserved: true,
        leaf_checks: [{ leaf_id: "l1", payload_still_admissible: true, prior_terminal_cost: [0], post_terminal_cost: [0] }], post_spent_W: [5e-10] }]
    });
    expect(slack.safe).toBe(false);
    expect(verifyOutOfTreeExplorationSafety({ budget_B: [0], spent_W_t: [0], remaining_horizon_h: 3, backup_tree_depth_d_t: 2, backup_tree_supremum_H_t: [0],
      backup_tree: { root_id: "r", nodes: [{ node_id: "r", step_cost: [0], child_ids: ["l", "c"] }, { node_id: "c", step_cost: [10], child_ids: ["l"] }], leaves: [{ leaf_id: "l", terminal_cost: [0] }] },
      exploration_outcomes: [{ outcome_id: "y1", step_cost_delta: [0], belief_shrunk_only: true, paid_set_monotone: true, backup_actions_preserved: true, terminal_payloads_preserved: true, node_checks: [{ node_id: "r", action_still_available: true, outcomes_subset_of_prior: true, prior_step_cost: [0], post_step_cost: [0] }, { node_id: "c", action_still_available: true, outcomes_subset_of_prior: true, prior_step_cost: [10], post_step_cost: [10] }], leaf_checks: [{ leaf_id: "l", payload_still_admissible: true, prior_terminal_cost: [0], post_terminal_cost: [0] }] }]
    }).violation_codes).toContain("exploration_unsafe:backup_tree_unverified");
  });
  it("separates recoverability from domain exhaustion and does not let req/pin entries mask each other", () => {
    const g = buildIsomorphicGraph(), expA = g.exps[0]!, o1 = g.obs[0]!;
    const img200 = { modality: "image_crop" as const, x_start: 0, x_end: 200, y_start: 0, y_end: 200, image_width: 200, image_height: 200, resolution_scale_permille: 1000 };
    const img50 = { modality: "image_crop" as const, x_start: 0, x_end: 50, y_start: 0, y_end: 50, image_width: 50, image_height: 50, resolution_scale_permille: 1000 };
    const imgExp: SourceExposureDescriptor = { ...expA, locator: img200 };
    const pinA = { workspace_id: expA.workspace_id, root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest, byte_length: expA.end_byte };
    const singleRoot: TaskContract = { ...g.contract, declared_scope: { domain_id: "dom-wp4", scope_kind: "frozen_authorized_subset", authorized_inventory_pins: [pinA] } };
    const item = (root: "root-a" | "root-b", over: Pick<MultimodalBundleItem, "item_id" | "locator" | "observation_ids"> & Partial<MultimodalBundleItem>): MultimodalBundleItem =>
      ({ root_id: root, source_version: "v1", content_digest: `dig-${root}`, projection_fidelity: "lossless_exact", ...over });
    const base = { contract: g.contract, observations: g.obs, equality_edges: g.eq, difference_edges: g.diff, scope_certificate: g.scope, exposures: g.exps };
    const runCrop = (id: string, loc: typeof img200) => verifyMultimodalBundleSufficiency({
      contract: singleRoot, observations: [o1], scope_certificate: makeClosedScope([imgExp], [o1]), exposures: [imgExp],
      bundle: { bundle_id: id, workspace_id: "ws-wp4", items: [item("root-a", { item_id: "c1", observation_ids: [o1.observation_id], locator: loc })] }
    });
    const lie = runCrop("b-lie", { ...img200, x_end: 1, y_end: 1, image_width: 1, image_height: 1 });
    expect(lie.invalidation_reasons).toContain("scope_invalidated:crop_truncated");
    expect(lie.reduction.scope_status).toBe("open");
    expect(lie.reduction.task_answer_bounds.singleton_answer).toBeUndefined();
    const tiny = runCrop("b-tiny", { ...img200, x_end: 1, y_end: 1 });
    expect(tiny.invalidation_reasons).toContain("scope_invalidated:incomplete_multimodal_domain");
    expect(tiny.reduction.certificate_assumptions).not.toContain("scope_status:exhausted_under_contract");
    expect(tiny.recoverable_observation_ids).toEqual([o1.observation_id]);
    const maskReq = verifyMultimodalBundleSufficiency({
      ...base, observation_requirements: [{ observation_id: "obs-3", required_locator: { ...img200, x_end: 10, y_end: 10 } }],
      bundle: { bundle_id: "b-mask-req", workspace_id: "ws-wp4", items: [
        item("root-a", { item_id: "i1", observation_ids: ["obs-1", "obs-1b"], locator: img50 }),
        item("root-b", { item_id: "i2", observation_ids: ["obs-2"], locator: img200 }),
        item("root-b", { item_id: "i3", observation_ids: ["obs-3"], required_target_locator: img200, locator: { ...img200, x_end: 10, y_end: 10 } })
      ] }
    });
    expect(maskReq.invalidation_reasons).toContain("scope_invalidated:crop_truncated");
    const emptyEdges = verifyMultimodalBundleSufficiency({
      ...base, observation_requirements: [{ observation_id: "obs-1", required_reference_edges: [] }, { observation_id: "obs-1b", required_reference_edges: [] }],
      bundle: { bundle_id: "b-empty-edges", workspace_id: "ws-wp4",
        pinned_sources: [{ root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", expected_clock_rate_hz: 30, required_reference_edges: [[0, 1]] }],
        items: [item("root-a", { item_id: "v1", observation_ids: ["obs-1", "obs-1b"], locator: { modality: "video_segment", start_frame: 1, end_frame: 2, total_frames: 5, clock_rate_hz: 30, reference_closure_frames: [1] } })] }
    });
    expect(emptyEdges.invalidation_reasons).toContain("scope_invalidated:clock_or_reference_closure_broken");
    const dupPins = verifyMultimodalBundleSufficiency({
      ...base, bundle: { bundle_id: "b-dup-pins", workspace_id: "ws-wp4",
        pinned_sources: [{ root_id: "root-a", source_version: "v1", content_digest: "dig-root-a" }, { root_id: "root-a", source_version: "v2", content_digest: "dig-root-a" }],
        items: [item("root-a", { item_id: "i1", observation_ids: ["obs-1", "obs-1b"], locator: img50 })] }
    });
    expect(dupPins.invalidation_reasons).toContain("scope_invalidated:snapshot_pin_mismatch");
    const unbound = verifyMultimodalBundleSufficiency({
      ...base, bundle: { bundle_id: "b-unbound", workspace_id: "ws-wp4", items: [
        item("root-a", { item_id: "t1", observation_ids: [], locator: { modality: "text_utf8_span", start_byte: 0, end_byte: g.exps[0]!.end_byte } }),
        item("root-b", { item_id: "t2", observation_ids: [], locator: { modality: "text_utf8_span", start_byte: 0, end_byte: g.exps[1]!.end_byte } })
      ] }
    });
    expect(unbound.recoverable_observation_ids).toEqual(["obs-1", "obs-1b", "obs-2", "obs-3"]);
    expect(unbound.unrecoverable_observation_ids).toEqual([]);
    expect(unbound.invalidation_reasons).toEqual([]);
    expect(unbound.reduction.semantic_status).toBe("certified_complete");
    expect(unbound.reduction.observed_count_bounds).toMatchObject({ min: 3, max: 3 });
    const openPartial = verifyMultimodalBundleSufficiency({
      contract: singleRoot, observations: [o1], exposures: [expA],
      bundle: { bundle_id: "b-open-partial", workspace_id: "ws-wp4", items: [item("root-a", { item_id: "c1", observation_ids: [o1.observation_id], locator: { ...img50, x_end: 10, y_end: 10 } })] }
    });
    expect(openPartial.recoverable_observation_ids).toEqual([o1.observation_id]);
    expect(openPartial.reduction.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
    const self1x1 = verifyMultimodalBundleSufficiency({
      contract: singleRoot, observations: [], scope_certificate: makeClosedScope([expA], []), exposures: [expA],
      bundle: { bundle_id: "b-self-1x1", workspace_id: "ws-wp4", items: [item("root-a", { item_id: "c1", observation_ids: [], locator: { modality: "image_crop", x_start: 0, x_end: 1, y_start: 0, y_end: 1, image_width: 1, image_height: 1, resolution_scale_permille: 1000 } })] }
    });
    expect(self1x1.reduction.scope_status).toBe("open"); expect(self1x1.reduction.semantic_status).toBe("partial_with_bounds");
    const fullVid = { modality: "video_segment" as const, start_frame: 0, end_frame: 5, total_frames: 5, clock_rate_hz: 30, reference_closure_frames: [0, 1, 2, 3, 4] };
    const vidExp: SourceExposureDescriptor = { ...expA, locator: fullVid };
    expect(verifyMultimodalBundleSufficiency({ contract: singleRoot, observations: [o1], scope_certificate: makeClosedScope([vidExp], [o1]), exposures: [vidExp],
      bundle: { bundle_id: "b-clock-exp", workspace_id: "ws-wp4", items: [item("root-a", { item_id: "v1", observation_ids: [o1.observation_id], delivered_decode_frames: [0, 1, 2, 3, 4], locator: { ...fullVid, clock_rate_hz: 24 } })] }
    }).invalidation_reasons).toContain("scope_invalidated:clock_or_reference_closure_broken");
    const kClock = verifyMultimodalBundleSufficiency({
      ...base, contract: { ...g.contract, objective: { kind: "at_least_k", threshold_k: 1 } },
      bundle: { bundle_id: "b-k-clock", workspace_id: "ws-wp4",
        pinned_sources: [{ root_id: "root-a", source_version: "v1", content_digest: "dig-root-a", expected_clock_rate_hz: 30, expected_total_frames: 5 }, { root_id: "root-b", source_version: "v1", content_digest: "dig-root-b", expected_clock_rate_hz: 30, expected_total_frames: 5 }],
        items: [
          item("root-a", { item_id: "v1", observation_ids: ["obs-1", "obs-1b"], delivered_decode_frames: [0, 1, 2, 3, 4], locator: { ...fullVid, clock_rate_hz: 24 } }),
          item("root-b", { item_id: "v2", observation_ids: ["obs-2", "obs-3"], delivered_decode_frames: [0, 1, 2, 3, 4], locator: fullVid })
        ] }
    });
    expect(kClock.reduction).toMatchObject({ semantic_status: "partial_with_bounds", scope_status: "open", has_informative_bound: true, task_answer_bounds: { min: 2, max: "unbounded" } });
    expect(kClock.reduction.task_answer_bounds.singleton_answer).toBeUndefined();
    expect(kClock.reduction.certificate_assumptions).toContain("scope_status:open");
    expect(kClock.invalidation_reasons).toContain("scope_invalidated:clock_or_reference_closure_broken");
    expect(verifyMultimodalBundleSufficiency({
      contract: singleRoot, observations: [o1], scope_certificate: makeClosedScope([vidExp], [o1]), exposures: [vidExp],
      bundle: { bundle_id: "b-vid-img", workspace_id: "ws-wp4", pinned_sources: [{ root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest, expected_image_width: 32, expected_image_height: 32 }], items: [] }
    }).invalidation_reasons).toContain("scope_invalidated:clock_or_reference_closure_broken");
    const nulExp: SourceExposureDescriptor = { ...expA, root_id: "video", source_version: "a\u0000b", content_digest: "dig-n", locator: fullVid };
    const nulPin = { workspace_id: nulExp.workspace_id, root_id: nulExp.root_id, source_version: nulExp.source_version, content_digest: nulExp.content_digest, byte_length: nulExp.end_byte };
    const nulCol = verifyMultimodalBundleSufficiency({
      contract: { ...g.contract, declared_scope: { domain_id: "dom-wp4", scope_kind: "frozen_authorized_subset", authorized_inventory_pins: [nulPin] } },
      observations: [], scope_certificate: makeClosedScope([nulExp], []), exposures: [nulExp],
      bundle: { bundle_id: "b-nul", workspace_id: "ws-wp4", items: [{ item_id: "v-col", root_id: "video\u0000a", source_version: "b", content_digest: "dig-n", projection_fidelity: "lossless_exact", observation_ids: [], delivered_decode_frames: [0, 1, 2, 3, 4], locator: fullVid }] }
    });
    expect(nulCol.invalidation_reasons).toContain("scope_invalidated:incomplete_multimodal_domain");
    expect(nulCol.reduction.semantic_status).not.toBe("certified_complete");
    expect(verifyMultimodalBundleSufficiency({
      contract: singleRoot, observations: [], scope_certificate: makeClosedScope([expA], []), exposures: [expA],
      bundle: { bundle_id: "b-pin-ver", workspace_id: "ws-wp4", pinned_sources: [{ root_id: expA.root_id, source_version: "v-other", content_digest: expA.content_digest }], items: [] }
    }).invalidation_reasons).toContain("scope_invalidated:snapshot_pin_mismatch");
  });
  it("rejects full image_crop and video_segment against an explicit text_utf8_span exposure and certifies covering text", () => {
    const g = buildIsomorphicGraph(), expA = g.exps[0]!, o1 = g.obs[0]!;
    expect(expA.locator).toBeUndefined();
    const textLoc = { modality: "text_utf8_span" as const, start_byte: 0, end_byte: expA.end_byte };
    const typedExp = issueHostSpanCatalog({ ...expA, locator: textLoc }).exposure;
    expect(typedExp.locator).toEqual(textLoc);
    const pinA = { workspace_id: expA.workspace_id, root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest, byte_length: expA.end_byte };
    const singleRoot: TaskContract = { ...g.contract, declared_scope: { domain_id: "dom-wp4", scope_kind: "frozen_authorized_subset", authorized_inventory_pins: [pinA] } };
    const base = { contract: singleRoot, observations: [o1], scope_certificate: makeClosedScope([typedExp], [o1]), exposures: [typedExp] };
    const item = (over: Pick<MultimodalBundleItem, "item_id" | "locator"> & Partial<MultimodalBundleItem>): MultimodalBundleItem =>
      ({ root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest, projection_fidelity: "lossless_exact", observation_ids: [o1.observation_id], ...over });
    const img32 = { modality: "image_crop" as const, x_start: 0, x_end: 32, y_start: 0, y_end: 32, image_width: 32, image_height: 32, resolution_scale_permille: 1000 };
    const crop = verifyMultimodalBundleSufficiency({
      ...base, bundle: { bundle_id: "b-typed-text-img", workspace_id: "ws-wp4",
        pinned_sources: [{ root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest, expected_image_width: 32, expected_image_height: 32 }],
        items: [item({ item_id: "i1", locator: img32 })] }
    });
    expect(crop.invalidation_reasons).toContain("scope_invalidated:crop_truncated");
    expect(crop.recoverable_observation_ids).toEqual([]);
    expect(crop.reduction.semantic_status).toBe("partial_with_bounds");
    expect(crop.reduction.task_answer_bounds.singleton_answer).toBeUndefined();
    const fullVid = { modality: "video_segment" as const, start_frame: 0, end_frame: 5, total_frames: 5, clock_rate_hz: 30, reference_closure_frames: [0, 1, 2, 3, 4] };
    const vid = verifyMultimodalBundleSufficiency({
      ...base, bundle: { bundle_id: "b-typed-text-vid", workspace_id: "ws-wp4",
        pinned_sources: [{ root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest, expected_clock_rate_hz: 30, expected_total_frames: 5 }],
        items: [item({ item_id: "v1", delivered_decode_frames: [0, 1, 2, 3, 4], locator: fullVid })] }
    });
    expect(vid.invalidation_reasons).toContain("scope_invalidated:clock_or_reference_closure_broken");
    expect(vid.reduction.semantic_status).toBe("partial_with_bounds");
    const text = verifyMultimodalBundleSufficiency({
      ...base, bundle: { bundle_id: "b-typed-text-ok", workspace_id: "ws-wp4", items: [item({ item_id: "t1", locator: textLoc })] }
    });
    expect(text.invalidation_reasons).toEqual([]);
    expect(text.reduction.semantic_status).toBe("certified_complete");
    expect(text.reduction.task_answer_bounds).toEqual({ min: 1, max: 1, singleton_answer: 1 });
  });
  it("certifies OCR lossy_with_raw_fallback onto an image domain and rejects text CLOCK demands", () => {
    const g = buildIsomorphicGraph(), expA = g.exps[0]!, o1 = g.obs[0]!;
    const imgLoc = { modality: "image_crop" as const, x_start: 0, x_end: 50, y_start: 0, y_end: 50, image_width: 50, image_height: 50, resolution_scale_permille: 1000 };
    const imgExp: SourceExposureDescriptor = { ...expA, locator: imgLoc };
    const pinA = { workspace_id: expA.workspace_id, root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest, byte_length: expA.end_byte };
    const singleRoot: TaskContract = { ...g.contract, declared_scope: { domain_id: "dom-wp4", scope_kind: "frozen_authorized_subset", authorized_inventory_pins: [pinA] } };
    const ocr = verifyMultimodalBundleSufficiency({
      contract: singleRoot, observations: [o1], scope_certificate: makeClosedScope([imgExp], [o1]), exposures: [imgExp],
      bundle: { bundle_id: "b-ocr-cx13", workspace_id: "ws-wp4", items: [{
        item_id: "ocr1", root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest,
        projection_fidelity: "lossy_with_raw_fallback", observation_ids: [o1.observation_id],
        locator: { modality: "text_utf8_span", start_byte: 0, end_byte: expA.end_byte }, raw_fallback_locator: imgLoc
      }] }
    });
    expect(ocr.invalidation_reasons).toEqual([]);
    expect(ocr.reduction.semantic_status).toBe("certified_complete");
    expect(ocr.reduction.task_answer_bounds).toEqual({ min: 1, max: 1, singleton_answer: 1 });
    const textLoc = { modality: "text_utf8_span" as const, start_byte: 0, end_byte: expA.end_byte };
    const textItem = (id: string, obsIds: readonly string[]): MultimodalBundleItem =>
      ({ item_id: id, root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest, projection_fidelity: "lossless_exact", observation_ids: obsIds, locator: textLoc });
    const clockReq = [{ observation_id: o1.observation_id, expected_clock_rate_hz: 30 }];
    const clockBase = { contract: singleRoot, observations: [o1], scope_certificate: makeClosedScope([expA], [o1]), exposures: [expA], observation_requirements: clockReq };
    const boundClock = verifyMultimodalBundleSufficiency({ ...clockBase, bundle: { bundle_id: "b-text-clock-bound", workspace_id: "ws-wp4", items: [textItem("t1", [o1.observation_id])] } });
    expect(boundClock.invalidation_reasons).toContain("scope_invalidated:clock_or_reference_closure_broken");
    expect(boundClock.reduction.semantic_status).toBe("partial_with_bounds");
    const unboundClock = verifyMultimodalBundleSufficiency({ ...clockBase, bundle: { bundle_id: "b-text-clock-unbound", workspace_id: "ws-wp4", items: [textItem("t1", [])] } });
    expect(unboundClock.invalidation_reasons).toContain("scope_invalidated:clock_or_reference_closure_broken");
    expect(unboundClock.reduction.semantic_status).toBe("partial_with_bounds");
    const ocrClock = verifyMultimodalBundleSufficiency({
      contract: singleRoot, observations: [o1], scope_certificate: makeClosedScope([imgExp], [o1]), exposures: [imgExp],
      observation_requirements: clockReq,
      bundle: { bundle_id: "b-ocr-clock", workspace_id: "ws-wp4", items: [{
        item_id: "ocr-clk", root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest,
        projection_fidelity: "lossy_with_raw_fallback", observation_ids: [o1.observation_id],
        locator: { modality: "text_utf8_span", start_byte: 0, end_byte: expA.end_byte }, raw_fallback_locator: imgLoc
      }] }
    });
    expect(ocrClock.invalidation_reasons).toContain("scope_invalidated:clock_or_reference_closure_broken");
    expect(ocrClock.unrecoverable_observation_ids).toEqual([o1.observation_id]);
    expect(ocrClock.reduction.semantic_status).toBe("partial_with_bounds");
  });
});
