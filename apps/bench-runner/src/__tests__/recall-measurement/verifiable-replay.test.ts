import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import { AlayaError } from "@do-soul/alaya-protocol";
import {
  VERIFIABLE_RUN_MANIFEST_CONTRACT,
  sha256Utf8,
  type VerifiableRunManifest
} from "../../runs/recall-measurement/verifiable-replay/verifiable-run-manifest.js";
import {
  NOT_REPLAYABLE,
  publicDeliveryBoundary,
  replayPublicResponses,
  type PublicReplayRequest,
  type PublicResponseArtifact
} from "../../runs/recall-measurement/verifiable-replay/replay-public-responses.js";
import { evaluateIsolated } from "../../runs/recall-measurement/verifiable-replay/isolated-evaluator.js";
import { DINNER_RUBRIC, PET_RUBRIC, TANK_RUBRIC, legacyScorePets } from
  "../../runs/recall-measurement/verifiable-replay/historical-rescore.js";
import { lmeAccounting, locomoAccounting } from "../../runs/recall-measurement/verifiable-replay/cohort-reconciliation.js";
import {
  WP1_HISTORICAL_ALAYA_ROOT,
  WP1_MEASUREMENT_CLOSURE_REL,
  emitWp1MeasurementClosure
} from "../../runs/recall-measurement/verifiable-replay/wp1-measurement-closure.js";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterEach(() => { expect(isolation.violations).toEqual([]); vi.restoreAllMocks(); });
afterAll(() => { isolation.restore(); });

const WORKTREE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../");
const CLOCK = "2026-11-26T00:00:00.000Z";

function manifest(mode: VerifiableRunManifest["execution_mode"]): VerifiableRunManifest {
  return {
    contract: VERIFIABLE_RUN_MANIFEST_CONTRACT,
    producer_digest: sha256Utf8("producer"),
    consumer_digest: sha256Utf8("consumer"),
    dirty_patch_digest: sha256Utf8("clean"),
    dataset_id: "longmemeval_s",
    cohort_manifest_digest: sha256Utf8("cohort"),
    task_contract_version: "c54-wp1-v1",
    index_generation: "1",
    source_snapshot_pins: [{ pin_id: "snap", digest: sha256Utf8("snap") }],
    candidate_pool_digest: sha256Utf8("pool"),
    encoder_id: "bounded-index-v1",
    decoder_id: "bounded-index-v1",
    reader_model_spec: {
      model_id: "gpt-4o-mini-2024-07-18", temperature: 0, top_p: 1, max_tokens: 512,
      prompt_digest: sha256Utf8("prompt")
    },
    judge_spec: { judge_id: "isolated-structured-set-count-v1", spec_digest: sha256Utf8("judge") },
    resource_budget: { max_total_tokens: 6000, max_total_tokens_unit: "utf8_bytes", max_actions: 8 },
    cache_protocol: "offline_jsonl_v1",
    execution_mode: mode
  };
}

function request(query = "Which pets does Melanie have?"): PublicReplayRequest {
  return { query, observed_at: CLOCK };
}

function recallArtifact(text: string, extra?: Partial<PublicResponseArtifact>): PublicResponseArtifact {
  return {
    artifact_id: extra?.artifact_id ?? "recall-1",
    tool: "soul.recall",
    response_view: extra?.response_view ?? "ordinary",
    body: extra?.body ?? { results: [{ content_preview: text }] },
    declared_public_digest: extra?.declared_public_digest,
    extra_spans: extra?.extra_spans
  };
}

it("maps every native exposure to public response bytes and rejects tamper or unmapped text", () => {
  const artifact = recallArtifact("Bailey lives with Oliver and Luna.");
  const replayed = replayPublicResponses({
    request: request(), response_artifacts: [artifact], manifest: manifest("native_public")
  });
  expect(replayed.status).toBe("replayed");
  expect(replayed.exposures).toHaveLength(1);
  expect(replayed.exposures[0]?.text).toBe("Bailey lives with Oliver and Luna.");
  expect(replayed.reader_input).toContain("Bailey lives with Oliver and Luna.");
  expect(replayed.reader_input).not.toContain("FROZEN_OPENING");
  const digest = replayed.provenance_receipts[0]?.public_bytes_digest;
  expect(digest).toMatch(/^sha256:[0-9a-f]{64}$/u);
  const pinned = recallArtifact("Bailey lives with Oliver and Luna.", { declared_public_digest: digest });
  expect(replayPublicResponses({
    request: request(), response_artifacts: [pinned], manifest: manifest("native_public")
  }).provenance_receipts[0]?.public_bytes_digest).toBe(digest);
  const shadowed = recallArtifact("public bytes", {
    body: {
      results: [{ content_preview: "public bytes" }],
      member: { opening: "FROZEN_OPENING" },
      gold: "Oscar",
      case_id: "conv-26:53"
    }
  });
  const publicOnly = replayPublicResponses({
    request: request(), response_artifacts: [shadowed], manifest: manifest("native_public")
  });
  expect(publicDeliveryBoundary(publicOnly)).toContain("public bytes");
  expect(publicDeliveryBoundary(publicOnly)).not.toContain("FROZEN_OPENING");
  expect(publicDeliveryBoundary(publicOnly)).not.toContain("Oscar");
  expect(() => replayPublicResponses({
    request: request(),
    response_artifacts: [recallArtifact("tampered text", { declared_public_digest: digest })],
    manifest: manifest("native_public")
  })).toThrowError(AlayaError);
  try {
    replayPublicResponses({
      request: request(),
      response_artifacts: [recallArtifact("tampered text", { declared_public_digest: digest })],
      manifest: manifest("native_public")
    });
  } catch (error) {
    if (error instanceof AlayaError) expect(error.code).toBe(NOT_REPLAYABLE);
    else throw error;
  }
  try {
    replayPublicResponses({
      request: request(),
      response_artifacts: [recallArtifact("public bytes", {
        extra_spans: [{ path: "member.opening", text: "FROZEN_OPENING" }]
      })],
      manifest: manifest("native_public")
    });
  } catch (error) {
    if (error instanceof AlayaError) expect(error.code).toBe(NOT_REPLAYABLE);
    else throw error;
  }
});

it("keeps producer output byte-identical when case_id, gold, and frozen tables change", () => {
  const artifacts = [
    recallArtifact("opened passage"),
    {
      artifact_id: "open-1",
      tool: "soul.open_pointer" as const,
      response_view: "passage" as const,
      body: { object_kind: "source_evidence", content: { content: "passage view text", gist: null } }
    }
  ];
  const base = { request: request(), response_artifacts: artifacts, manifest: manifest("native_public") };
  const original = publicDeliveryBoundary(replayPublicResponses(base));
  const mutated = publicDeliveryBoundary(replayPublicResponses(Object.assign({}, base, {
    case_id: "conv-26:53", gold: "Oliver Luna Bailey", frozen_members: [{ opening: "FROZEN", rank: 1 }]
  })));
  const randomized = publicDeliveryBoundary(replayPublicResponses(Object.assign({}, base, {
    case_id: crypto.randomUUID(), gold: String(Math.random()), frozen_members: [{ opening: crypto.randomUUID() }]
  })));
  const stripped = publicDeliveryBoundary(replayPublicResponses({
    request: base.request, response_artifacts: base.response_artifacts, manifest: base.manifest
  }));
  expect(mutated).toBe(original);
  expect(randomized).toBe(original);
  expect(stripped).toBe(original);
});

it("rejects the five negative structured-count classes and does not pass unparseable text", () => {
  const oscar = evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Oliver, Luna, Bailey, and Oscar — four pets"
  });
  expect(legacyScorePets(oscar.diagnostic_lexical_containment.required_hits.join(" ")).correct
    || legacyScorePets("Oliver Luna Bailey Oscar four pets").correct).toBe(true);
  expect(legacyScorePets("Oliver, Luna, Bailey, and Oscar — four pets").correct).toBe(true);
  expect(oscar.structured_set_count_verdict).toBe("fail");
  expect(oscar.structured_reasons.some((reason) => reason.startsWith("extra_entity:Oscar"))).toBe(true);
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has four pets: Oliver, Luna, and Bailey."
  }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has three pets: Oliver, Luna, and not Bailey."
  }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({
    gold: DINNER_RUBRIC,
    prediction: "You attended 3 dinner parties: Alex last week, Sarah yesterday, and Mike two weeks ago."
  }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "1. a\n2. b\n3. c"
  }).structured_set_count_verdict).toBe("fail");
  const pending = evaluateIsolated({ gold: TANK_RUBRIC, prediction: "not sure about the aquarium." });
  expect(pending.structured_set_count_verdict).toBe("unparseable_pending");
  expect(pending.structured_set_count_verdict).not.toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has three pets: Oliver, Luna, and Bailey."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({ gold: PET_RUBRIC, prediction: "   " }).official_judge_verdict).toBe("invalid_or_empty");
});

it("accounts LME 500 and LoCoMo 1986 without silent drops and writes WP1 closure artifacts", () => {
  const tmp = mkdtempSync(join(tmpdir(), "c54-wp1-"));
  const emitted = emitWp1MeasurementClosure({
    alayaRoot: WP1_HISTORICAL_ALAYA_ROOT,
    worktreeRoot: WORKTREE_ROOT,
    outputDir: tmp
  });
  expect(lmeAccounting(JSON.parse(`[${readFileSync(join(tmp, "lme500_reconciled_manifest.jsonl"), "utf8")
    .trim().split("\n").join(",")}]`)).total).toBe(500);
  expect(emitted.lme.total).toBe(500);
  expect(emitted.lme.answerable).toBe(470);
  expect(emitted.lme.abstention).toBe(30);
  expect(emitted.lme.c50_488).toBe(488);
  expect(emitted.lme.historical_467).toBe(467);
  expect(emitted.lme.historical_467_answerable).toBe(458);
  expect(emitted.lme.historical_467_abs).toBe(9);
  expect(emitted.lme.uncached_answerable).toBe(12);
  expect(emitted.lme.non_scored_abs).toBe(21);
  expect(emitted.d23.overall.mixed_467.msg5).toEqual({ n: 467, any: 447, all: 361 });
  expect(emitted.d23.overall.answerable_458.msg5).toEqual({ n: 458, any: 439, all: 353 });
  expect(emitted.d23.overall.abstention_9.msg5).toEqual({ n: 9, any: 8, all: 8 });
  expect(emitted.locomo.total).toBe(1986);
  expect(emitted.locomo.retrieval_annotated).toBe(1982);
  expect(emitted.locomo.gold_zero).toBe(4);
  expect(emitted.locomo.bad_annotation).toBe(5);
  expect(locomoAccounting(JSON.parse(`[${readFileSync(join(tmp, "locomo1986_reconciled_manifest.jsonl"), "utf8")
    .trim().split("\n").join(",")}]`)).total).toBe(1986);
  const pet = emitted.rescores.find((row) => row.case_id === "conv-26:53" && row.run === "c54-cf2-complete-go");
  expect(pet?.legacy?.correct).toBe(true);
  expect(pet?.isolated?.structured_set_count_verdict).toBe("fail");
  expect(pet?.oscar_four_pets_false_positive_rejected).toBe(true);
  expect(emitted.provenance.stage_3).toBe("diagnostic_fixture");
  expect(emitted.provenance.stage_4).toBe("contaminated_by_frozen_shadowing");
  expect(emitted.provenance.citations["member.opening || openedText"].occurrences).toBeGreaterThan(0);
  expect(emitted.provenance.citations["pageJobs"].occurrences).toBeGreaterThan(0);
  expect(emitted.provenance.citations["dinner.members"].occurrences).toBeGreaterThan(0);
  expect(emitted.provenance.citations["policyFor(caseId)"].occurrences).toBeGreaterThan(0);
  const durable = join(WP1_HISTORICAL_ALAYA_ROOT, WP1_MEASUREMENT_CLOSURE_REL);
  mkdirSync(durable, { recursive: true });
  emitWp1MeasurementClosure({
    alayaRoot: WP1_HISTORICAL_ALAYA_ROOT, worktreeRoot: WORKTREE_ROOT, outputDir: durable
  });
  expect(readFileSync(join(durable, "WP1_MEASUREMENT_CLOSURE_REPORT.md"), "utf8")).toContain("LongMemEval-S 500");
}, 120_000);
