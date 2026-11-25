import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ASSOCIATION_DOMAIN_ID,
  AdmittedTransferSchema,
  AssociationCapContractSchema,
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  ClaimDemandSchema,
  ClosureCertificateSchema,
  CompletenessReportSchema,
  FacetModeSchema,
  CompletenessStatusSchema,
  ConditionalFieldSha256DigestSchema,
  ContinuationSchema,
  EMITTED_REVISIONS_MAX,
  CoverageRegionKindSchema,
  CoverageRegionSchema,
  FieldGradeSchema,
  GuardKindSchema,
  GuardSchema,
  ProposedGuardSchema,
  HARD_IDENTITY_TRANSFER_ID,
  HARD_IDENTITY_TRANSFER_VERSION,
  IDENTITY_NORMALIZATION_ID,
  InformationIndexSchema,
  MILLIGRADE_BOTTOM,
  MILLIGRADE_TOP,
  MilligradeSchema,
  ObserverStatusSchema,
  ProductStateKeySchema,
  QueryInterpretationSchema,
  QueryFacetObligationSchema,
  QueryProgramSchema,
  QueryViewSchema,
  RepresentationDecisionSchema,
  RequestBudgetSchema,
  Sha256HexSchema,
  SnapshotIdSchema,
  SnapshotReadLeaseSchema,
  capContractId,
  formatConditionalFieldDigest
} from "../../../recall/conditional-field/index.js";
import { SoulMemorySearchRequestSchema } from "../../../surfaces/mcp-memory-search-types.js";
import {
  COMPATIBILITY_DISPOSITIONS,
  COMPATIBILITY_LEDGER
} from "./compatibility-ledger.fixture.js";
import {
  ORDINARY_LANGUAGE_ADMISSION_STATUSES,
  OWNERSHIP_LEDGER,
  OWNERSHIP_OWNERS
} from "./ownership-ledger.fixture.js";

describe("conditional-field schemas", () => {
  it("keeps epsilon and empty as distinct parseable kinds", () => {
    const epsilon = QueryProgramSchema.parse({ schema_version: 1, kind: "epsilon" });
    const empty = QueryProgramSchema.parse({ schema_version: 1, kind: "empty" });
    expect(epsilon.kind).toBe("epsilon");
    expect(empty.kind).toBe("empty");
    expect(epsilon.kind).not.toBe(empty.kind);
    expect(() => QueryProgramSchema.parse({ schema_version: 1, kind: "epsilon", extra: true }))
      .toThrow();
  });

  it("rejects milligrades outside 0..1000 and accepts the bounds", () => {
    expect(MilligradeSchema.parse(MILLIGRADE_BOTTOM)).toBe(0);
    expect(MilligradeSchema.parse(MILLIGRADE_TOP)).toBe(1000);
    expect(() => MilligradeSchema.parse(-1)).toThrow();
    expect(() => MilligradeSchema.parse(1001)).toThrow();
    expect(() => MilligradeSchema.parse(12.5)).toThrow();
    expect(ASSOCIATION_DOMAIN_ID).toBe("assoc.bottleneck.milligrade.v1");
    expect(CONDITIONAL_FIELD_SCHEMA_VERSION).toBe(1);
  });

  it("defaults facet_mode to same_path and threshold_milligrades to 0", () => {
    const view = QueryViewSchema.parse({
      schema_version: 1,
      requested_roles: ["requested", "associated"]
    });
    expect(view.facet_mode).toBe("same_path");
    expect(view.threshold_milligrades).toBe(0);
    expect(view.facet_obligations).toBeUndefined();
    expect(view.enumeration_policy).toBe("native_query");
    expect(view.result_kind_view).toBe("mixed");
    expect(view.protocol_version).toBeUndefined();
    expect(view.supported_result_kinds).toBeUndefined();
    expect(FacetModeSchema.parse("independent")).toBe("independent");
    const relation = QueryProgramSchema.parse({
      schema_version: 1,
      kind: "relation",
      relation_kind: "associated_config",
      source_variable: "r",
      target_variable: "c",
      guard: {
        schema_version: 1,
        kind: "interval_relation",
        verdict: "true",
        variable: "r",
        time_scope: "anchor"
      }
    });
    expect(relation).toMatchObject({
      kind: "relation",
      facet_mode: "same_path",
      threshold_milligrades: 0
    });
    const obligation = QueryFacetObligationSchema.parse({
      obligation_id: "ob-a",
      domain_id: ASSOCIATION_DOMAIN_ID,
      requiredness: "required",
      threshold_milligrades: 800,
      version: "1"
    });
    expect(obligation.predicate).toBe("threshold");
    expect(obligation.witness_compatibility).toBe("same_path");
    const withObligations = QueryViewSchema.parse({
      schema_version: 1,
      requested_roles: ["associated"],
      facet_obligations: [obligation]
    });
    expect(withObligations.facet_obligations).toHaveLength(1);
    expect(() => QueryViewSchema.parse({
      schema_version: 1,
      requested_roles: ["associated"],
      facet_obligations: [obligation, { ...obligation, domain_id: ASSOCIATION_DOMAIN_ID }]
    })).toThrow();
  });

  it("requires closure product_state_sufficient and repeat count 1..8", () => {
    expect(() => QueryProgramSchema.parse({
      schema_version: 1,
      kind: "closure",
      product_state_sufficient: false,
      body: { schema_version: 1, kind: "epsilon" }
    })).toThrow();
    const closure = QueryProgramSchema.parse({
      schema_version: 1,
      kind: "closure",
      product_state_sufficient: true,
      body: { schema_version: 1, kind: "epsilon" }
    });
    expect(closure.kind).toBe("closure");
    expect(() => QueryProgramSchema.parse({
      schema_version: 1,
      kind: "repeat",
      count: 0,
      body: { schema_version: 1, kind: "epsilon" }
    })).toThrow();
    expect(() => QueryProgramSchema.parse({
      schema_version: 1,
      kind: "repeat",
      count: 9,
      body: { schema_version: 1, kind: "epsilon" }
    })).toThrow();
    expect(QueryProgramSchema.parse({
      schema_version: 1,
      kind: "repeat",
      count: 8,
      body: { schema_version: 1, kind: "empty" }
    }).kind).toBe("repeat");
  });

  it("parses recursive programs, guards, budgets, and digest forms", () => {
    const program = QueryProgramSchema.parse({
      schema_version: 1,
      kind: "sequence",
      steps: [
        { schema_version: 1, kind: "epsilon" },
        {
          schema_version: 1,
          kind: "hyperedge",
          join: "and",
          premises: [
            { schema_version: 1, kind: "empty" },
            { schema_version: 1, kind: "alternative", options: [{ schema_version: 1, kind: "epsilon" }] }
          ]
        }
      ]
    });
    expect(program.kind).toBe("sequence");
    expect(GuardSchema.parse({ schema_version: 1, kind: "equality" }).verdict).toBe("unresolved");
    expect(() => ProposedGuardSchema.parse({
      schema_version: 1,
      kind: "authorization",
      verdict: "true"
    })).toThrow();
    expect(ProposedGuardSchema.parse({ schema_version: 1, kind: "authorization" })).not.toHaveProperty("verdict");
    expect(GuardKindSchema.options).toEqual([
      "equality",
      "source_bound_entity",
      "interval_relation",
      "authorization",
      "query_predicate"
    ]);
    expect(RequestBudgetSchema.parse({
      schema_version: 1,
      work_units: 100,
      memory_bytes: 4096,
      page_budget: 800,
      finalization_reserve: 20,
      min_envelope: 10
    }).min_envelope).toBe(10);
    const hex = "a".repeat(64);
    expect(Sha256HexSchema.parse(hex)).toBe(hex);
    expect(ConditionalFieldSha256DigestSchema.parse(formatConditionalFieldDigest(hex)))
      .toBe(`sha256:${hex}`);
    expect(() => formatConditionalFieldDigest("zz")).toThrow();
  });

  it("keeps completeness dimensions independent and representation policy frozen", () => {
    const completeness = CompletenessReportSchema.parse({
      schema_version: 1,
      logical_index: "complete",
      observed_coverage: "open",
      transport: "partial",
      payload: "unavailable",
      representation: "resource_rejected"
    });
    expect(completeness.logical_index).toBe("complete");
    expect(completeness.observed_coverage).toBe("open");
    const distinguished = CompletenessReportSchema.parse({
      ...completeness,
      interpretation_coverage: "open",
      claim_coverage: "open",
      explanation_coverage: "open",
      order_coverage: "open",
      pending_computation: "open",
      certificate_id: "cert-membership"
    });
    expect(distinguished.order_coverage).not.toBe(distinguished.logical_index);
    expect(ClosureCertificateSchema.parse({
      schema_version: 1,
      certificate_id: "q1:pred:op:assoc.bottleneck.milligrade.v1:upper_excludes_predicate",
      query_id: "q1",
      predicate_id: "pred",
      operator_id: "op",
      domain_id: ASSOCIATION_DOMAIN_ID,
      coverage_premise: "upper_excludes_predicate",
      closed_effects: ["membership"],
      comparison: "gt",
      threshold_milligrades: 800,
      uses_raw_predicate: true
    }).closed_effects).toEqual(["membership"]);
    expect(RepresentationDecisionSchema.parse({
      schema_version: 1,
      policy: "construct_index_then_page_then_payload",
      page_budget: 800,
      identity_tie_break: "serialization"
    }).policy).toBe("construct_index_then_page_then_payload");
    expect(ProductStateKeySchema.parse({
      schema_version: 1,
      target: {
        kind: "memory_entry",
        workspace_id: "ws",
        object_id: "r",
        source_revision: "rev"
      },
      program_state: "accepting",
      hypothesis_id: "h0",
      binding_context: "default",
      time_state: "as_of"
    }).target).toMatchObject({ kind: "memory_entry", object_id: "r" });
    expect(InformationIndexSchema.parse({
      schema_version: 1,
      query_id: "q1",
      snapshot_id: `sha256:${"b".repeat(64)}`,
      result_version: "v1",
      entries: [],
      completeness,
      continuation: null,
      representation: {
        schema_version: 1,
        policy: "construct_index_then_page_then_payload",
        page_budget: 800,
        identity_tie_break: "serialization"
      }
    }).continuation).toBeNull();
  });

  it("records the live-field compatibility ledger with frozen dispositions", () => {
    const fields = COMPATIBILITY_LEDGER.map((row) => row.field);
    expect(fields).toEqual([
      "query",
      "recent_turn",
      "source_observed_at",
      "since/until/time_field",
      "max_results",
      "delivery_path",
      "ranking_authority",
      "host_context",
      "scope_class/dimension/domain_tags",
      "persisted_old_receipts",
      "rebuildable_projections",
      "operational_feedback",
      "continuation",
      "second_production_selector",
      "enumeration_policy",
      "result_kind_view",
      "tagged_target"
    ]);
    for (const row of COMPATIBILITY_LEDGER) {
      expect(COMPATIBILITY_DISPOSITIONS).toContain(row.disposition);
    }
    expect(COMPATIBILITY_LEDGER.find((row) => row.field === "query")?.disposition)
      .toBe("already-migrated");
    expect(COMPATIBILITY_LEDGER.find((row) => row.field === "recent_turn")?.disposition)
      .toBe("ignore-on-target");
    expect(COMPATIBILITY_LEDGER.find((row) => row.field === "second_production_selector")?.disposition)
      .toBe("forbidden-second-selector");
    expect(COMPATIBILITY_LEDGER.find((row) => row.field === "persisted_old_receipts")?.disposition)
      .toBe("freeze-live");
    expect(COMPATIBILITY_LEDGER.find((row) => row.field === "operational_feedback")?.disposition)
      .toBe("unreachable-on-target");
    expect(COMPATIBILITY_LEDGER.find((row) => row.field === "ranking_authority")?.disposition)
      .toBe("freeze-live");
    expect(COMPATIBILITY_LEDGER.find((row) => row.field === "ranking_authority")?.note)
      .toMatch(/ignore|0\.3\.x/);
  });

  it("requires interpretation status and a snapshot pin", () => {
    const interpretation = QueryInterpretationSchema.parse({
      schema_version: 1,
      query_id: "q1",
      status: "resolved",
      snapshot_id: `sha256:${"b".repeat(64)}`,
      program: { schema_version: 1, kind: "epsilon" },
      view: { schema_version: 1, requested_roles: ["requested"] },
      holes: [],
      hypotheses: [],
      interpretation_clock: "2026-09-06T00:00:00.000Z",
      time_window: {
        start: "2026-09-05T00:00:00.000Z",
        end: "2026-09-06T00:00:00.000Z"
      }
    });
    expect(interpretation.status).toBe("resolved");
    expect(interpretation.snapshot_id.startsWith("sha256:")).toBe(true);
    expect(() => QueryInterpretationSchema.parse({
      schema_version: 1,
      query_id: "q1",
      program: { schema_version: 1, kind: "epsilon" },
      view: { schema_version: 1, requested_roles: ["requested"] },
      holes: [],
      hypotheses: []
    })).toThrow();
  });

  it("freezes snapshot leases, invalidated completeness, and extra observer statuses", () => {
    expect(SnapshotReadLeaseSchema.parse({
      schema_version: 1,
      lease_id: "lease-1",
      snapshot_id: `sha256:${"b".repeat(64)}`,
      query_id: "q1",
      status: "active"
    }).status).toBe("active");
    expect(CompletenessStatusSchema.parse("invalidated")).toBe("invalidated");
    expect(ObserverStatusSchema.parse("cancelled")).toBe("cancelled");
    expect(ObserverStatusSchema.parse("unknown")).toBe("unknown");
    expect(CoverageRegionKindSchema.options).toEqual([
      "seed",
      "adjacency",
      "guard",
      "binding",
      "discovery",
      "hypothesis",
      "program_branch",
      "source_domain",
      "output_obligation",
      "cursor",
      "certificate"
    ]);
    expect(CoverageRegionSchema.parse({
      schema_version: 1,
      region_id: "discovery",
      kind: "discovery",
      status: "open"
    }).kind).toBe("discovery");
    const unseen = CoverageRegionSchema.parse({
      schema_version: 1,
      region_id: "unseen-source",
      kind: "source_domain",
      status: "unknown",
      source_domain: "source_evidence",
      hypothesis_id: "h0",
      program_branch: "accepting",
      output_obligations: ["membership"],
      cursor_id: "source-cursor",
      coverage_role: "required",
      semantic_effects: ["membership", "grade_bound"],
      conservative_bound_milligrades: 1000
    });
    expect(unseen.kind).toBe("source_domain");
    expect(unseen).not.toHaveProperty("product_state");
  });

  it("keeps an exclusive ownership ledger and ordinary-language admission statuses", () => {
    expect(OWNERSHIP_LEDGER.map((row) => row.owner)).toEqual([...OWNERSHIP_OWNERS]);
    const seen = new Set<string>();
    for (const row of OWNERSHIP_LEDGER) {
      for (const path of row.paths) {
        expect(seen.has(path), path).toBe(false);
        seen.add(path);
      }
    }
    expect(ORDINARY_LANGUAGE_ADMISSION_STATUSES).toEqual([
      "resolved",
      "hypotheses",
      "partial",
      "unsupported",
      "malformed",
      "resource_rejected"
    ]);
    const leftoverReference = OWNERSHIP_LEDGER.find((row) =>
      row.paths.includes("packages/graph-algorithms/src/max-min-field.ts")
    );
    const queryCompiler = OWNERSHIP_LEDGER.find((row) =>
      row.paths.includes("packages/core/src/recall/conditional-field/query/")
    );
    expect(leftoverReference?.classification).toBe("already-written");
    expect(queryCompiler?.paths).toContain("packages/core/src/recall/conditional-field/query/");
    expect(OWNERSHIP_LEDGER.map((row) => row.owner)).not.toContain("live-unowned");
    expect(OWNERSHIP_LEDGER.find((row) => row.classification === "retired-deleted")?.paths)
      .toEqual([
        "packages/core/src/recall/decision/budget-aware-q/",
        "packages/core/src/recall/decision/query-proof/",
        "packages/core/src/recall/retrieval/indexed-family-read.ts",
        "packages/core/src/recall/delivery/canonical-delivery.ts",
        "packages/core/src/recall/coarse-filter/coarse-filter-pipeline.ts",
        "packages/core/src/recall/coarse-filter/coarse-filter.ts",
        "packages/core/src/recall/coarse-filter/coarse-filter-result.ts",
        "packages/core/src/recall/runtime/query/prepare-recall-request.ts",
        "packages/core/src/recall/runtime/query/prepare-recall-query-condition.ts",
        "packages/core/src/recall/field/family-rank-base.ts",
        "packages/core/src/recall/scoring/integrated-flood-scoring.ts",
        "packages/core/src/recall/scoring/flood-slice-axis.ts"
      ]);
    expect(OWNERSHIP_LEDGER.find((row) => row.classification === "retained-exception")?.paths)
      .toContain("packages/protocol/src/recall/field-contract/");
  });
});

function sha256Hex(preimage: string): string {
  return createHash("sha256").update(preimage, "utf8").digest("hex");
}

describe("conditional-field transfer identity and request coverage", () => {
  const milligradeContract = AssociationCapContractSchema.parse({
    domain_id: ASSOCIATION_DOMAIN_ID,
    normalization: IDENTITY_NORMALIZATION_ID,
    transfer_id: HARD_IDENTITY_TRANSFER_ID,
    transfer_version: HARD_IDENTITY_TRANSFER_VERSION
  });

  it("requires cap-contract normalization and keeps capContractId stable", () => {
    expect(() => AssociationCapContractSchema.parse({
      domain_id: ASSOCIATION_DOMAIN_ID,
      transfer_id: HARD_IDENTITY_TRANSFER_ID,
      transfer_version: HARD_IDENTITY_TRANSFER_VERSION
    })).toThrow();
    expect(milligradeContract.normalization).toBe(IDENTITY_NORMALIZATION_ID);
    const cosine = AssociationCapContractSchema.parse({
      domain_id: ASSOCIATION_DOMAIN_ID,
      normalization: "l2.dot.v1",
      transfer_id: "policy.cosine.linear.milligrade.v1",
      transfer_version: "1"
    });
    const first = capContractId(milligradeContract, sha256Hex);
    const second = capContractId({ ...milligradeContract }, sha256Hex);
    expect(first).toBe(second);
    expect(first).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(capContractId(cosine, sha256Hex)).not.toBe(first);
    expect(capContractId({
      ...milligradeContract,
      transfer_version: "2"
    }, sha256Hex)).not.toBe(first);
  });

  it("parses FieldGrade and AdmittedTransfer", () => {
    const grade = FieldGradeSchema.parse({
      milligrades: 1000,
      cap_contract_id: capContractId(milligradeContract, sha256Hex)
    });
    expect(grade.milligrades).toBe(1000);
    expect(AdmittedTransferSchema.parse({
      schema_version: 1,
      transfer_id: HARD_IDENTITY_TRANSFER_ID,
      transfer_version: HARD_IDENTITY_TRANSFER_VERSION,
      query_id: "q1",
      relation_instance_id: "rel-1",
      relation_revision: "rev-1",
      direction: "forward",
      hypothesis_id: "h0",
      binding: "default",
      time_state: "as_of",
      cap_contract: milligradeContract,
      milligrades: 1000
    }).transfer_id).toBe(HARD_IDENTITY_TRANSFER_ID);
  });

  it("defaults claim demand required_claim to any", () => {
    expect(ClaimDemandSchema.parse({
      variable: "h",
      proposition_kind: "common_cause",
      argument_variables: ["r", "h"]
    }).required_claim).toBe("any");
    expect(ClaimDemandSchema.parse({
      variable: "h",
      proposition_kind: "common_cause",
      argument_variables: ["r", "h"],
      required_claim: "supported"
    }).required_claim).toBe("supported");
  });

  it("bounds continuation emitted_revisions and accepts an optional capability", () => {
    const snapshot_id = `sha256:${"b".repeat(64)}`;
    const base = {
      schema_version: 1 as const,
      continuation_id: "page-1",
      query_id: "q1",
      snapshot_id,
      result_version: "v1",
      expires_at: "2099-01-01T00:00:00.000Z",
      cursor: "offset-1"
    };
    expect(ContinuationSchema.parse({
      ...base,
      capability: "a".repeat(64),
      emitted_revisions: { "product-1": "rev-1" }
    }).capability).toBe("a".repeat(64));
    expect(ContinuationSchema.parse({
      ...base,
      snapshot_id: "snap:v1:ws:rev:2026-01-01T00:00:00.000Z",
      capability: "cap_0123456789abcdef0123456789abcdef"
    }).capability).toBe("cap_0123456789abcdef0123456789abcdef");
    expect(SnapshotIdSchema.safeParse("snap:v1:ws:rev").success).toBe(true);
    expect(SnapshotIdSchema.safeParse(`sha256:${"b".repeat(64)}`).success).toBe(true);
    expect(SnapshotIdSchema.safeParse("").success).toBe(false);
    expect(SnapshotIdSchema.safeParse(" snap:v1:ws").success).toBe(false);
    expect(SnapshotIdSchema.safeParse("snap:v1:ws ").success).toBe(false);
    expect(SnapshotIdSchema.safeParse("   ").success).toBe(false);
    expect(EMITTED_REVISIONS_MAX).toBe(4096);
    const tooMany: Record<string, string> = {};
    for (let index = 0; index <= EMITTED_REVISIONS_MAX; index += 1) {
      tooMany[`product-${String(index)}`] = "rev";
    }
    expect(() => ContinuationSchema.parse({ ...base, emitted_revisions: tooMany })).toThrow();
  });

  it("accepts MCP request capability fields without changing the default kind view", () => {
    const parsed = SoulMemorySearchRequestSchema.parse({
      query: "needle",
      scope_class: null,
      dimension: null,
      domain_tags: null,
      max_results: 5,
      protocol_version: 1,
      supported_result_kinds: ["memory_entry", "source_evidence"],
      supports_source_evidence: true,
      supports_product_updates: true,
      cap_contracts: [milligradeContract],
      claim_demands: [{
        variable: "h",
        proposition_kind: "common_cause",
        argument_variables: ["r", "h"]
      }]
    });
    expect(parsed.result_kind_view).toBe("mixed");
    expect(parsed.protocol_version).toBe(1);
    expect(parsed.supports_source_evidence).toBe(true);
    expect(QueryViewSchema.parse({
      schema_version: 1,
      requested_roles: ["requested", "associated"],
      protocol_version: 1,
      supported_result_kinds: ["memory_entry", "source_evidence"]
    }).supported_result_kinds).toEqual(["memory_entry", "source_evidence"]);
    expect(parsed.claim_demands?.[0]?.required_claim).toBe("any");
  });

  it("keeps legacy enumeration values parseable while the live default is native query", () => {
    const request = {
      query: "needle", scope_class: null, dimension: null, domain_tags: null, max_results: 5
    };
    expect(SoulMemorySearchRequestSchema.parse(request).enumeration_policy).toBe("native_query");
    // Historical values keep their recorded meaning for readers and requests;
    // only live execution refuses to run them as an ordinary route.
    expect(SoulMemorySearchRequestSchema.parse({ ...request, enumeration_policy: "canonical" })
      .enumeration_policy).toBe("canonical");
    expect(SoulMemorySearchRequestSchema.parse({ ...request, enumeration_policy: "associative",
      cap_contracts: [milligradeContract] }).enumeration_policy).toBe("associative");
  });

  it("rejects associative MCP recall without declared cap_contracts", () => {
    const associative = {
      query: "needle",
      scope_class: null,
      dimension: null,
      domain_tags: null,
      max_results: 5,
      enumeration_policy: "associative" as const
    };
    expect(SoulMemorySearchRequestSchema.safeParse(associative).success).toBe(false);
    expect(SoulMemorySearchRequestSchema.safeParse({ ...associative, cap_contracts: [] }).success).toBe(false);
    const parsed = SoulMemorySearchRequestSchema.parse({
      ...associative,
      cap_contracts: [milligradeContract]
    });
    expect(parsed.enumeration_policy).toBe("associative");
    expect(parsed.cap_contracts).toEqual([milligradeContract]);
  });

  it("still parses the historical closure certificate shape", () => {
    expect(ClosureCertificateSchema.parse({
      schema_version: 1,
      certificate_id: "q1:pred:op:assoc.bottleneck.milligrade.v1:upper_excludes_predicate",
      query_id: "q1",
      predicate_id: "pred",
      operator_id: "op",
      domain_id: ASSOCIATION_DOMAIN_ID,
      coverage_premise: "upper_excludes_predicate",
      closed_effects: ["membership"]
    }).includes_source_only).toBeUndefined();
    expect(ClosureCertificateSchema.parse({
      schema_version: 1,
      certificate_id: "q1:pred:op:assoc.bottleneck.milligrade.v1:required_regions_irrelevant",
      query_id: "q1",
      predicate_id: "pred",
      operator_id: "op",
      domain_id: ASSOCIATION_DOMAIN_ID,
      coverage_premise: "required_regions_irrelevant",
      closed_effects: ["membership", "claim", "order"],
      program_id: "program-1",
      result_kind_view: "mixed",
      target_kinds: ["memory_entry", "source_evidence"],
      source_domains: ["source_evidence"],
      hypothesis_id: "h0",
      binding: "default",
      includes_source_only: true,
      closed_obligations: ["membership", "claim", "order"]
    }).includes_source_only).toBe(true);
  });
});
