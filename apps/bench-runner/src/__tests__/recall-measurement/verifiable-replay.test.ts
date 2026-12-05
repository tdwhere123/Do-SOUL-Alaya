import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
  DINNER_CASE_ID,
  DINNER_RUBRIC,
  PET_RUBRIC,
  TANK_RUBRIC,
  classifyCf2CausalProvenance,
  legacyScorePets
} from "../../runs/recall-measurement/verifiable-replay/historical-rescore.js";
import { historicalCoverage, joinHistoricalRun } from "../../runs/recall-measurement/verifiable-replay/historical-records.js";
import {
  D23_UNCONT_ARM,
  validateLme500Join,
  type LmeScoreRow
} from "../../runs/recall-measurement/verifiable-replay/cohort-reconciliation.js";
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

function sourceItem(label: string, text: string): Record<string, unknown> {
  const bytes = Buffer.byteLength(text, "utf8");
  return {
    kind: "source_passage",
    label,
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
  };
}

function passagePage(text: string): unknown {
  return {
    response_view: "passage",
    passage_version: 1,
    passage_kind: "page",
    delivery_id: "delivery_passage",
    total_count: 1,
    items: [sourceItem("R01", text)]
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

it("preserves adjacent delivery_id, governed text, directory quotes, and open_pointer spans", () => {
  const bound = manifest("native_public");
  const recallBody = {
    response_view: "passage",
    passage_version: 1,
    passage_kind: "page",
    delivery_id: "delivery_passage",
    total_count: 2,
    shared_qualifiers: { source_disclosure: { evaluated_as_of: CLOCK } },
    items: [
      { ...sourceItem("R01", "Bailey lives here"), source_disclosure: {} },
      { kind: "memory_entry", object_id: "mem-1", object_kind: "memory_entry", text: "governed body" }
    ],
    directory: [{
      kind: "directory_statement",
      label: "R02",
      date: "2026-05-01",
      line: "Opening line that is long enough to save bytes",
      producer: "first-message",
      in_pool: false,
      attribution: { status: "quoted", recorded_role: "user", opening_quote: "quoted opening" }
    }]
  };
  const openPassage = {
    response_view: "passage",
    passage_version: 1,
    passage_kind: "read",
    delivery_id: "delivery_parent",
    label: "R01",
    item: sourceItem("R01", "parent fragment"),
    adjacent: [{
      relation: "prev_round_in_session",
      step: 1,
      delivery_id: "delivery_child",
      label: "R02",
      passage: sourceItem("R02", "neighbor fragment")
    }]
  };
  const openOrdinary = {
    object_id: "mem-1",
    object_kind: "memory_entry",
    target: { kind: "memory_entry", workspace_id: "workspace-1", object_id: "mem-1", source_revision: "rev" },
    content: {
      object_id: "mem-1",
      object_kind: "memory_entry",
      schema_version: 1,
      content: "abcdefghij",
      domain_tags: [],
      evidence_refs: [],
      span: { content_start: 7, content_end: 9, retained_extent: "body", content_complete: true, original_complete: true }
    }
  };
  const recalled = replay("native_public", [artifact("page", "soul.recall", "passage", recallBody, bound)]);
  expect(recalled.exposures.some((row) => row.text === "governed body" && row.path === "items[1].text")).toBe(true);
  expect(recalled.exposures.some((row) => row.path === "directory[0].attribution.opening_quote" && row.text === "quoted opening")).toBe(true);
  expect(recalled.exposures.find((row) => row.path.includes("fragments[0].text"))?.shared_qualifiers)
    .toEqual(recallBody.shared_qualifiers);
  expect(recalled.exposures.find((row) => row.path === "directory[0].line")?.shared_qualifiers)
    .toEqual(recallBody.shared_qualifiers);
  const adjacent = replay("native_public", [artifact("read", "soul.open_pointer", "passage", openPassage, bound)]);
  const neighbor = adjacent.exposures.find((row) => row.text === "neighbor fragment");
  expect(neighbor?.delivery_id).toBe("delivery_child");
  expect(neighbor?.label).toBe("R02");
  const opened = replay("native_public", [artifact("open", "soul.open_pointer", "ordinary", openOrdinary, bound)]);
  expect(opened.exposures[0]?.start_byte).toBe(7);
  expect(opened.exposures[0]?.end_byte).toBe(9);
  expect(opened.exposures[0]?.source_target).toEqual(openOrdinary.target);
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
  expect(evaluateIsolated({ gold: PET_RUBRIC, prediction: "Oliver, Luna, Bailey" }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver. Alice has Luna and Bailey."
  }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({
    gold: DINNER_RUBRIC,
    prediction: "You attended 3 dinner parties. Alex hosted yesterday. Sarah hosted last week. Mike hosted two weeks ago. May 29, 2023."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: DINNER_RUBRIC,
    prediction: "You attended 3 dinner parties: Alex on May 20, 2023, Sarah on May 15, 2023, and Mike on May 7, 2023."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie's pets' names are Luna, Oliver, and Bailey. Thus, there are three distinct qualifying instances of Melanie's pets' names."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has 3 pets: Oliver, Luna, Bailey, and Charlie"
  }).structured_reasons.some((row) => row === "extra_entity:Charlie")).toBe(true);
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver; Alice has Luna and Bailey."
  }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver, while Alice has Luna and Bailey."
  }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Alice has two pets. She named them Luna and Bailey."
  }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has three pets. Their names are Oliver, Luna, and Bailey."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Alice has birds (Melanie has Oliver and Luna and Bailey)."
  }).structured_set_count_verdict).toBe("pass");
  const parentheticalAlice = evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver (Alice has Luna and Bailey)."
  });
  expect(parentheticalAlice.structured_set_count_verdict).toBe("fail");
  expect(parentheticalAlice.structured_reasons.some((row) => row.startsWith("wrong_subject"))).toBe(true);
  const belonged = evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver. Luna and Bailey belong to Alice."
  });
  expect(belonged.structured_set_count_verdict).toBe("fail");
  expect(belonged.structured_reasons).toEqual(expect.arrayContaining(["wrong_subject:Luna", "wrong_subject:Bailey"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Oliver, Luna, and Bailey belong to Melanie, while Max belongs to Alice."
  }).structured_set_count_verdict).toBe("pass");
  const wereOwned = evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver. Luna and Bailey were owned by Alice."
  });
  expect(wereOwned.structured_set_count_verdict).toBe("fail");
  expect(wereOwned.structured_reasons).toEqual(expect.arrayContaining(["wrong_subject:Luna", "wrong_subject:Bailey"]));
  const ownedBy = evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver. Luna and Bailey owned by Alice."
  });
  expect(ownedBy.structured_set_count_verdict).toBe("fail");
  expect(ownedBy.structured_reasons).toEqual(expect.arrayContaining(["wrong_subject:Luna", "wrong_subject:Bailey"]));
  const coordinated = evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Oliver belongs to Melanie and Luna and Bailey belong to Alice."
  });
  expect(coordinated.structured_set_count_verdict).toBe("fail");
  expect(coordinated.structured_reasons).toEqual(expect.arrayContaining(["wrong_subject:Luna", "wrong_subject:Bailey"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver, Luna, and Bailey (Charlie)."
  }).structured_reasons.some((row) => row === "extra_entity:Charlie")).toBe(true);
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver, Luna, and Bailey (not Charlie)."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver, Luna, and Bailey (Alice has Max)."
  }).structured_set_count_verdict).toBe("pass");
  const commaOwned = evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver. Luna, Bailey, Max were owned by Alice."
  });
  expect(commaOwned.structured_set_count_verdict).toBe("fail");
  expect(commaOwned.structured_reasons).toEqual(expect.arrayContaining(["wrong_subject:Luna", "wrong_subject:Bailey"]));
  const andOwned = evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver. Luna, Bailey and Max were owned by Alice."
  });
  expect(andOwned.structured_set_count_verdict).toBe("fail");
  expect(andOwned.structured_reasons).toEqual(expect.arrayContaining(["wrong_subject:Luna", "wrong_subject:Bailey"]));
  const mixedOwned = evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver, Luna, Bailey, and Max were owned by Alice."
  });
  expect(mixedOwned.structured_set_count_verdict).toBe("fail");
  expect(mixedOwned.structured_reasons).toEqual(expect.arrayContaining(["wrong_subject:Luna", "wrong_subject:Bailey"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Alice has birds (Melanie has Oliver, Luna, and Bailey)."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver, Luna, and Bailey (Charlie, and Alice has Max)."
  }).structured_reasons).toEqual(expect.arrayContaining(["extra_entity:Charlie"]));
  const andPassiveList = evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver, and Luna, Bailey, Max were owned by Alice."
  });
  expect(andPassiveList.structured_set_count_verdict).toBe("fail");
  expect(andPassiveList.structured_reasons).toEqual(expect.arrayContaining(["wrong_subject:Luna", "wrong_subject:Bailey"]));
  const lunaKept = evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver and Luna, and Bailey was owned by Alice."
  });
  expect(lunaKept.structured_set_count_verdict).toBe("fail");
  expect(lunaKept.structured_reasons).toEqual(expect.arrayContaining(["wrong_subject:Bailey"]));
  expect(lunaKept.structured_reasons.some((row) => row === "wrong_subject:Luna")).toBe(false);
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver and Luna and Bailey (Melanie has Charlie, and Alice has Max)."
  }).structured_reasons).toEqual(expect.arrayContaining(["extra_entity:Charlie"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver, Luna, and Bailey (Melanie has Charlie; Alice has Max)."
  }).structured_reasons).toEqual(expect.arrayContaining(["extra_entity:Charlie"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver and Luna and Bailey and Charlie."
  }).structured_reasons).toEqual(expect.arrayContaining(["extra_entity:Charlie"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver, Luna, and Bailey. Melanie also has Charlie."
  }).structured_reasons).toEqual(expect.arrayContaining(["extra_entity:Charlie"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver and Luna (not Oscar; Melanie has Bailey)."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has Oliver, Luna, and Bailey. Charlie belongs to Melanie."
  }).structured_reasons).toEqual(expect.arrayContaining(["extra_entity:Charlie"]));
});

it("passes WP4b natural/human predictions and rejects total/subset/extra/swapped-time regressions", () => {
  const wp4bPetsNoSupp =
    "Melanie's pets are named Luna and Oliver. She describes them as sweet and playful, noting that they really liven up her house.";
  const wp4bPetsConsumed =
    "Melanie has two pets named Luna and Oliver. Additionally, she mentioned getting another cat named Bailey.";
  const wp4bPetsHuman =
    "Melanie has two pets named Luna and Oliver. Additionally, she mentioned that they recently got another cat named Bailey.";
  const wp4bTanksNoSupp =
    "You currently have a total of 8 tanks, including the small 1-gallon tank that you set up for your friend's kid.";
  const wp4bTanksConsumed =
    "You currently have three tanks:\n\n1. A small 1-gallon tank that you set up for your friend's kid.\n2. A 20-gallon community tank that you've recently set up, named \"Amazonia.\"\n3. A 5-gallon tank that you previously had, which contained a solitary betta fish named Finley.\n\nSo, including the tank for your friend's kid, you have a total of three tanks.";
  const wp4bTanksHuman =
    "You currently have a total of 3 tanks: \n\n1. A small 1-gallon tank that you set up for your friend's kid.\n2. Your old 5-gallon tank where you kept a solitary betta fish named Finley.\n3. Your new 20-gallon community tank, which you've named \"Amazonia.\"";

  expect(evaluateIsolated({ gold: PET_RUBRIC, prediction: wp4bPetsConsumed }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({ gold: PET_RUBRIC, prediction: wp4bPetsHuman }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({ gold: TANK_RUBRIC, prediction: wp4bTanksConsumed }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({ gold: TANK_RUBRIC, prediction: wp4bTanksHuman }).structured_set_count_verdict).toBe("pass");

  const petsNoSupp = evaluateIsolated({ gold: PET_RUBRIC, prediction: wp4bPetsNoSupp });
  expect(petsNoSupp.structured_set_count_verdict).toBe("fail");
  expect(petsNoSupp.structured_reasons).toEqual(["required_not_affirmed:Bailey"]);

  const tanksNoSupp = evaluateIsolated({ gold: TANK_RUBRIC, prediction: wp4bTanksNoSupp });
  expect(tanksNoSupp.structured_set_count_verdict).toBe("fail");
  expect(tanksNoSupp.structured_reasons).toEqual(expect.arrayContaining([
    "required_not_affirmed:5-gallon",
    "required_not_affirmed:20-gallon",
    "wrong_stated_count"
  ]));

  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has a total of 2 pets: Luna, Oliver, and Bailey."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets named Luna and Oliver. She did not get another cat named Bailey."
  }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has 4 pets: Oliver, Luna, Bailey, and Oscar."
  }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({
    gold: TANK_RUBRIC,
    prediction: "You have 3 tanks: a 1-gallon tank, a 5-gallon tank, a 20-gallon tank, and an extra 10-gallon tank."
  }).structured_reasons).toEqual(expect.arrayContaining(["extra_entity:10-gallon"]));
  expect(evaluateIsolated({
    gold: DINNER_RUBRIC,
    prediction: "I attended 3 dinner parties: at Alex's two weeks ago, Sarah's last week, and Mike's yesterday."
  }).structured_set_count_verdict).toBe("fail");
  expect(evaluateIsolated({
    gold: DINNER_RUBRIC,
    prediction: "I attended 3 dinner parties: Alex's yesterday, Sarah's last week, and Mike's two weeks ago."
  }).structured_set_count_verdict).toBe("pass");

  const nonAsciiOwner = evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Élodie has 3 pets: Oliver, Luna, and Bailey. Melanie is my friend."
  });
  expect(nonAsciiOwner.structured_set_count_verdict).toBe("fail");
  expect(nonAsciiOwner.structured_reasons).toEqual(expect.arrayContaining([
    "wrong_subject:Oliver",
    "wrong_subject:Luna",
    "wrong_subject:Bailey"
  ]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has exactly two pets: Luna and Oliver. Additionally, she got another cat named Bailey."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna, Oliver, and Bailey. She also got groceries."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: DINNER_RUBRIC,
    prediction: "I attended 3 dinner parties: Alex (yesterday), Sarah (last week), and Mike (two weeks ago)."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. She also got groceries, but Bailey is a cat."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie had two pets named Luna and Oliver, and she later got another cat named Bailey."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: DINNER_RUBRIC,
    prediction: "I attended 3 dinner parties: Alex yesterday, Sarah last week (and Mike two weeks ago)."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. She also got groceries and Bailey is a cat."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie had two pets named Luna and Oliver and later got another cat named Bailey."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has one pet: Luna. She also has Oliver and Bailey who are rescues."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. She also got groceries with Bailey."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. She also got groceries for Bailey."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. She also adopted Bailey."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. She also got a cat named Bailey."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: DINNER_RUBRIC,
    prediction: "I attended 3 dinner parties: Alex yesterday, Sarah (last week, and Mike two weeks ago)."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: DINNER_RUBRIC,
    prediction: "I attended 3 dinner parties (Alex yesterday, Sarah last week, and Mike two weeks ago)."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: DINNER_RUBRIC,
    prediction: "I attended 3 dinner parties: Alex yesterday, Sarah (last week, and Mike yesterday)."
  }).structured_reasons).toEqual(expect.arrayContaining(["contradictory_time_binding:Mike:two weeks ago"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. She also got another bag of groceries with Bailey."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has one pet: Luna. She also adopted Oliver with Bailey."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. Bailey ate another bowl of food."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. Bailey also got groceries."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has one pet: Luna. She also adopted Oliver and Bailey."
  }).structured_set_count_verdict).toBe("pass");
  const tankTenGallonRubric = {
    ...TANK_RUBRIC,
    required_entities: ["5-gallon", "20-gallon", "10-gallon"],
    entity_aliases: {
      "5-gallon": ["5-gallon", "5 gallon"],
      "20-gallon": ["20-gallon", "20 gallon"],
      "10-gallon": ["10-gallon", "10 gallon"]
    }
  };
  expect(evaluateIsolated({
    gold: tankTenGallonRubric,
    prediction: "You have two tanks: a 5-gallon tank and a 20-gallon tank. Additionally, you have a 10-gallon tank."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: tankTenGallonRubric,
    prediction: "You have two tanks: a 5-gallon tank and a 20-gallon tank. You also got another filter with the 10-gallon tank."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has one pet: Luna. She also adopted Oliver with Luna and Bailey."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. She got groceries with another cat named Bailey."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. She adopted another cat (Bailey)."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: { ...PET_RUBRIC, count_units: ["pet"] },
    prediction: "Melanie has exactly two pets: Luna and Oliver. Bailey also got groceries."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. She also went shopping with a neighbor who adopted Bailey."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. She also got groceries (Bailey ate dinner)."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
  expect(evaluateIsolated({
    gold: PET_RUBRIC,
    prediction: "Melanie has two pets: Luna and Oliver. She adopted another cat (from a shelter) named Bailey."
  }).structured_set_count_verdict).toBe("pass");
  expect(evaluateIsolated({
    gold: { ...PET_RUBRIC, count_units: ["cases"] },
    prediction: "Exactly one case was resolved: Luna, Oliver, and Bailey."
  }).structured_reasons).toEqual(expect.arrayContaining(["wrong_stated_count"]));
});

// EXP2/CF2/D23 archives live in uncommitted .do-it/bench-runs; CI clones do not carry them.
it.skipIf(!existsSync(join(
  WP1_HISTORICAL_ALAYA_ROOT,
  ".do-it/bench-runs/openai-gpt-4o-mini/c54-stage2b-exp2/summary.json"
)))("covers every saved historical record and writes closure artifacts only under tmpdir", () => {
  const predictions = loadHistoricalPredictions(WP1_HISTORICAL_ALAYA_ROOT);
  const coverage = historicalCoverage(predictions);
  expect(coverage).toEqual({ reader_answers: 18, selector_only: 8 });
  expect(predictions.filter((row) => row.record_kind === "selector_only")
    .every((row) => typeof row.legacy_saved === "boolean")).toBe(true);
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
  const humanIdeal = emitted.rescores.find((row) =>
    row.run === "c54-cf2-complete-go" && row.case_id === "conv-26:53" && row.arm === "human_ideal_diagnostic");
  expect(humanIdeal?.isolated?.structured_set_count_verdict).toBe("pass");
  expect(outputDir.includes(tmpdir()) || outputDir.includes("c54-wp1-")).toBe(true);
});

it("rejects duplicate and foreign uncont5 time-arm score rows", () => {
  const ids = Array.from({ length: 500 }, (_, index) => `q${index}`);
  const o100 = ids.slice(0, 100);
  const dev2 = ids.slice(100, 388);
  const heldout = ids.slice(388, 488);
  const metric = { any: true, all: true };
  const score = (questionId: string, arm: string): LmeScoreRow => ({
    question_id: questionId, arm, scored: true, gold: 1,
    msg5: metric, msg10: metric, b2048: metric, b4096: metric, b8192: metric
  });
  const base = [
    ...ids.slice(0, 488).map((id) => score(id, "time+end-continuation")),
    ...ids.slice(0, 488).map((id) => score(id, D23_UNCONT_ARM))
  ];
  const join = { datasetQuestionIds: ids, o100, dev2, heldout };
  expect(() => validateLme500Join({ ...join, scores: [...base, score(ids[0]!, D23_UNCONT_ARM)] })).toThrow(AlayaError);
  expect(() => validateLme500Join({ ...join, scores: [...base, score("foreign-id", D23_UNCONT_ARM)] })).toThrow(AlayaError);
});

it("rejects null selector scores, missing stage-4 answers, and duplicate reader keys", () => {
  const reader = {
    record: "reader", case_id: "c1", arm: "arm1", answer: "hello", score: { correct: true }
  };
  const selector = {
    record: "selector", case_id: DINNER_CASE_ID, arm: "no_supplement", score: { correct: true }
  };
  const stage4 = {
    record: "stage4",
    arm_gap_guided: { reader: { answer: "guided", score: { correct: true } } },
    arm_unguided_control: { reader: { answer: "control", score: { correct: false } } }
  };
  const summary = {
    answers: { c1: { arm1: "hello" } },
    gates: { [DINNER_CASE_ID]: { no_supplement_correct: true } },
    stage4: {
      arm_gap_guided: { reader: { answer: "guided" } },
      arm_unguided_control: { reader: { answer: "control" } }
    }
  };
  const join = (artifacts: unknown[], next: unknown = summary) => joinHistoricalRun({
    run: "c54-cf2-complete-go", stage: "4", summary: next, artifacts
  });
  expect(join([reader, selector, stage4])).toHaveLength(4);
  expect(() => join([reader, { ...selector, score: null }, stage4])).toThrow(AlayaError);
  expect(() => join([reader, { ...selector, score: undefined }, stage4])).toThrow(AlayaError);
  expect(() => join([reader, selector, {
    record: "stage4",
    arm_gap_guided: stage4.arm_gap_guided,
    arm_unguided_control: { reader: { answer: null, score: { correct: false } } }
  }])).toThrow(AlayaError);
  expect(() => join([reader, selector, stage4], {
    answers: summary.answers,
    gates: summary.gates,
    stage4: {
      arm_gap_guided: { reader: { answer: "guided" } },
      arm_unguided_control: { reader: { answer: null } }
    }
  })).toThrow(AlayaError);
  expect(() => join([reader, { ...reader, answer: "hello" }, selector, stage4])).toThrow(AlayaError);
});
