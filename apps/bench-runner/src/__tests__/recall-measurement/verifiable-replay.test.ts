import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
  publicFrameDigest,
  replayPublicResponses,
  type PublicReplayRequest,
  type PublicResponseArtifact
} from "../../runs/recall-measurement/verifiable-replay/replay-public-responses.js";
import { evaluateIsolated } from "../../runs/recall-measurement/verifiable-replay/isolated-evaluator.js";
import {
  DINNER_RUBRIC,
  PET_RUBRIC,
  TANK_RUBRIC,
  classifyCf2CausalProvenance,
  legacyScorePets
} from "../../runs/recall-measurement/verifiable-replay/historical-rescore.js";
import { historicalCoverage } from "../../runs/recall-measurement/verifiable-replay/historical-records.js";
import {
  WP1_HISTORICAL_ALAYA_ROOT,
  emitWp1MeasurementClosure,
  loadHistoricalPredictions
} from "../../runs/recall-measurement/verifiable-replay/wp1-measurement-closure.js";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
const tempDirs: string[] = [];
afterEach(() => { expect(isolation.violations).toEqual([]); vi.restoreAllMocks(); });
afterAll(() => {
  isolation.restore();
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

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
    encoder_id: "enc-v1",
    decoder_id: "dec-v1",
    reader_model_spec: {
      model_id: "fixture-reader", temperature: 0, top_p: 1, max_tokens: 16, prompt_digest: sha256Utf8("prompt")
    },
    judge_spec: { judge_id: "fixture-judge", spec_digest: sha256Utf8("judge") },
    resource_budget: { max_total_tokens: 32, max_total_tokens_unit: "utf8_bytes" },
    cache_protocol: "none",
    execution_mode: mode
  };
}

function emptyRecall(): unknown {
  return { delivery_id: "delivery-empty", results: [], total_count: 0 };
}

function ordinaryRecall(preview: string): unknown {
  return {
    delivery_id: "delivery-1",
    protocol_version: 1,
    results: [{
      object_id: "memory",
      object_kind: "memory_entry",
      target: { kind: "memory_entry", workspace_id: "workspace-1", object_id: "memory", source_revision: "rev" },
      relevance_score: 0.5,
      content_preview: preview,
      evidence_pointers: [],
      selection_reason: "fixture",
      hypothesis_id: "hypothesis",
      output_binding: "binding",
      program_state: "accepting",
      time_state: "as_of",
      source_channels: [],
      score_factors: { activation: 0, relevance: 0 },
      budget_state: {
        token_estimate: 4, max_entries: 5, max_total_tokens: 100,
        remaining_entries: 4, remaining_tokens: 96, within_budget: true
      }
    }],
    total_count: 1
  };
}

function passagePage(text: string): unknown {
  const bytes = Buffer.byteLength(text, "utf8");
  return {
    response_view: "passage",
    passage_version: 1,
    passage_kind: "page",
    delivery_id: "delivery_passage",
    total_count: 1,
    items: [{
      kind: "source_passage",
      label: "R01",
      payload_available: true,
      fragments: [{ start_byte: 0, end_byte: bytes, text }],
      coverage: {
        covered_intervals: [{ start_byte: 0, end_byte: bytes }],
        retained_extent: "body",
        more_before: false,
        more_after: false,
        next_offset: null,
        original_fidelity: "original_body"
      }
    }]
  };
}

function artifact(id: string, tool: PublicResponseArtifact["tool"], view: PublicResponseArtifact["response_view"], body: unknown, bound: VerifiableRunManifest): PublicResponseArtifact {
  return {
    artifact_id: id,
    tool,
    response_view: view,
    body,
    declared_public_digest: publicFrameDigest({ manifest: bound, tool, response_view: view, raw_body: body })
  };
}

function replay(mode: VerifiableRunManifest["execution_mode"], artifacts: PublicResponseArtifact[], extra: Partial<PublicReplayRequest> = {}) {
  const bound = manifest(mode);
  return replayPublicResponses({
    request: { query: "pets?", observed_at: CLOCK, ...extra },
    response_artifacts: artifacts,
    manifest: bound
  });
}

it("replays protocol MCP frames, empty deliveries, and fail-closed required/tampered frames", () => {
  const bound = manifest("native_public");
  const empty = artifact("empty", "soul.recall", "ordinary", emptyRecall(), bound);
  const preview = artifact("preview", "soul.recall", "ordinary", ordinaryRecall("Melanie has Oliver"), bound);
  const passage = artifact("passage", "soul.recall", "passage", passagePage("Bailey lives here"), bound);
  const emptyReplay = replay("native_public", [empty]);
  expect(emptyReplay.exposures).toEqual([]);
  expect(emptyReplay.ledger.exposure_count).toBe(0);
  const delivered = replay("native_public", [preview, passage], { required_artifact_ids: ["preview", "passage"] });
  expect(delivered.exposures.map((row) => row.text)).toEqual(["Melanie has Oliver", "Bailey lives here"]);
  expect(delivered.exposures[1]?.start_byte).toBe(0);
  expect(delivered.exposures[1]?.end_byte).toBe(Buffer.byteLength("Bailey lives here", "utf8"));
  expect(delivered.exposures[1]?.delivery_id).toBe("delivery_passage");
  expect(delivered.exposures[1]?.label).toBe("R01");
  expect(() => replay("native_public", [preview], { required_artifact_ids: ["preview", "passage"] }))
    .toThrow(AlayaError);
  const fabricated = structuredClone(ordinaryRecall("public")) as { results: { passage?: string }[] };
  fabricated.results[0]!.passage = "frozen gold";
  expect(() => replay("native_public", [artifact("bad", "soul.recall", "ordinary", fabricated, bound)]))
    .toThrow(AlayaError);
  const deltaMissing = structuredClone(ordinaryRecall("public")) as { results: { source_disclosure?: unknown }[] };
  deltaMissing.results[0]!.source_disclosure = [];
  expect(() => replay("native_public", [artifact("delta", "soul.recall", "ordinary", deltaMissing, bound)]))
    .toThrow(AlayaError);
  const mutated = artifact("preview", "soul.recall", "ordinary", ordinaryRecall("Melanie has Oliver"), bound);
  (mutated as { declared_public_digest: string }).declared_public_digest = sha256Utf8("tamper");
  expect(() => replay("native_public", [mutated])).toThrow(AlayaError);
  expect(() => replay("native_public", [{
    ...preview,
    extra_spans: [{ path: "gold", text: "Oscar" }]
  }])).toThrow(AlayaError);
});

it("keeps native_public oracle-blind and emits a bound manifest", () => {
  const bound = manifest("native_public");
  const body = ordinaryRecall("public only");
  const row = artifact("r1", "soul.recall", "ordinary", body, bound);
  const request = { query: "q", observed_at: CLOCK, required_artifact_ids: ["r1"] };
  const clean = replayPublicResponses({ request, response_artifacts: [row], manifest: bound });
  const poisoned = {
    request,
    response_artifacts: [row],
    manifest: bound
  };
  Object.assign(poisoned, { case_id: "conv-26:53", gold: "Oscar", frozen_members: [{ opening: "secret" }] });
  const blinded = replayPublicResponses(poisoned);
  expect(publicDeliveryBoundary(blinded)).toBe(publicDeliveryBoundary(clean));
  expect(clean.provenance_receipts[0]?.public_bytes_digest).toBe(
    publicFrameDigest({ manifest: bound, tool: "soul.recall", response_view: "ordinary", raw_body: body })
  );
  expect(bound.reader_model_spec.model_id).not.toBe("gpt-4o-mini");
});

it("scores clause-local polarity, word boundaries, extras, subject, and time bindings", () => {
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has 3 pets: Oliver, Luna, and Bailey (not Oscar)."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Olivera, Lunatic, and Baileys"
  }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has 3 pets: Oliver, Luna, Bailey, and Charlie"
  }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Alice has Oliver, Luna, and Bailey. Melanie is my friend."
  }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver, Luna, and Bailey — four pets."
  }).structured_set_count_verdict).toBe("fail");
  const oscar = "Oliver, Luna, Bailey, and Oscar — four pets";
  expect(legacyScorePets(oscar).correct).toBe(true);
  expect(evaluateIsolated({ gold: PET_RUBRIC, prediction: oscar }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({ gold: TANK_RUBRIC, prediction: "1. 2. 3." }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({ gold: TANK_RUBRIC, prediction: "8 tanks" }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({ gold: PET_RUBRIC, prediction: "???" }).structured_set_count_verdict).toBe("unparseable_pending");
  expect(evaluateIsolated({
    gold: DINNER_RUBRIC,
    prediction: "You attended 3 dinner parties. Alex hosted yesterday. Sarah hosted last week. Mike hosted two weeks ago."
  }).structured_set_count_verdict).toBe("pass");
  const omitted = evaluateIsolated({
    gold: DINNER_RUBRIC,
    prediction: "You attended 3 dinner parties: Alex, Sarah, and Mike."
  });
  expect(omitted.structured_set_count_verdict).toBe("fail");
  expect(omitted.structured_reasons.some((row) => row.startsWith("missing_time_binding"))).toBe(true);
  const contradicted = evaluateIsolated({
    gold: DINNER_RUBRIC,
    prediction: "You attended 3 dinner parties. Alex hosted yesterday. Alex hosted last week. Sarah hosted last week. Mike hosted two weeks ago."
  });
  expect(contradicted.structured_set_count_verdict).toBe("fail");
  expect(contradicted.structured_reasons.some((row) => row.startsWith("contradictory_time_binding:Alex"))).toBe(true);
});

it("covers every saved historical record and writes closure artifacts only under tmpdir", () => {
  const predictions = loadHistoricalPredictions(WP1_HISTORICAL_ALAYA_ROOT);
  const coverage = historicalCoverage(predictions);
  expect(coverage).toEqual({ reader_answers: 18, selector_only: 8 });
  const provenance = classifyCf2CausalProvenance(readFileSync(join(
    WP1_HISTORICAL_ALAYA_ROOT,
    ".do-it/bench-runs/openai-gpt-4o-mini/c54-cf2-complete-go/run_cf2i_go.mjs"
  ), "utf8"));
  expect(provenance.stage_4.arms).toEqual(["gap_guided_reader", "unguided_control"]);
  expect(provenance.stage_4.hits.some((hit) => hit.marker === "member.opening" && hit.line > 0)).toBe(true);
  expect(provenance.stage_4.hits.some((hit) => hit.marker === "dinner.members")).toBe(true);
  const outputDir = mkdtempSync(join(tmpdir(), "c54-wp1-"));
  tempDirs.push(outputDir);
  const emitted = emitWp1MeasurementClosure({
    alayaRoot: WP1_HISTORICAL_ALAYA_ROOT,
    worktreeRoot: WORKTREE_ROOT,
    outputDir
  });
  expect(emitted.coverage).toEqual({ reader_answers: 18, selector_only: 8 });
  expect(emitted.d23.uncont5.mixed_467.msg5).toEqual({ n: 467, any: 425, all: 337 });
  expect(emitted.d23.uncont5.answerable_458.msg5).toEqual({ n: 458, any: 417, all: 329 });
  expect(emitted.d23.uncont5.abstention_9.msg5).toEqual({ n: 9, any: 8, all: 8 });
  expect(emitted.archived.granularity).toBe("archived_cohort_aggregate_only");
  expect(emitted.locomo.by_category["1"]?.total_qa).toBe(282);
  expect(emitted.locomo.by_category["2"]?.total_qa).toBe(321);
  expect(emitted.locomo.by_category["3"]?.total_qa).toBe(96);
  expect(emitted.locomo.by_category["4"]?.total_qa).toBe(841);
  expect(emitted.locomo.by_category["5"]?.total_qa).toBe(446);
  expect(emitted.locomo.gold_zero).toBe(4);
  expect(emitted.locomo.bad_annotation).toBe(5);
  expect(outputDir.includes(tmpdir()) || outputDir.includes("c54-wp1-")).toBe(true);
});
