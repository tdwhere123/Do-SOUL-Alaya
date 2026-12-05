import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareSourceIndexDocument, sourceIndexNativeRootKey, type QuestionTimePreference, type SourceIndexTarget } from "@do-soul/alaya-protocol";
import { SourceIndexAcquisition } from "../../source-index/source-index-acquisition.js";
import { agreedQuestionTimeHeadPrefix, recordedQuestionTime } from "../../source-index/question-time-preference.js";
import { fixture, configuration, fieldSha256, WORKSPACE, BUDGET, type Fixture } from
  "../../../../storage/src/__tests__/repos/source-index/source-index-fixture.js";
import { publishMessages, publishStatement } from
  "../../../../storage/src/__tests__/repos/source-index/source-template-fixture.js";
import { publishIndex, queryInput, query, admitScope, expectBounded } from "./source-index-acquisition-fixture.js";

const opened: Fixture[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const env of opened.splice(0)) env.database.close(); });
const preference: QuestionTimePreference = { interpretation_clock: "2026-09-07T00:00:00.000Z",
  intervals: [{ start: "2020-01-02", end: "2020-01-02" }] };
function setup(empty = false) {
  const env = fixture(); opened.push(env);
  const specs = empty ? [] : [...Array.from({ length: 18 }, (_, i) => ({ id: `native-${i}`, body: "needle a",
    vectors: [[1, 0, 0]], eventTime: i === 0 ? "2020-01-02T23:59:59.999Z" : "2020-01-01T12:00:00.000Z" })),
    { id: "time-only", body: `needle ${"noise ".repeat(100)}`, vectors: [[-1, 0, 0]], eventTime: "2020-01-02T00:00:00.000Z" }];
  const { config, records } = publishIndex(env, specs, configuration({ window_bytes: 4096, max_input_tokens: 4096 }));
  const input = queryInput(config, { allowance: { max_attempts: 128, max_roots: 16, max_vector_windows: 4096 } });
  return { env, input, records };
}
const ids = (result: ReturnType<typeof query>) => result.nominations.map(row => row.source.source_id);

describe("question time bounded preference through SQLite acquisition", () => {
  it("offers exact recorded-day roots while retaining unrestricted later recordings", () => {
    const { env, input } = setup();
    const baseline = query(env, input, admitScope);
    const day = { ...preference, intervals: [], literal_day: "2020-01-02" };
    const capture = env.database.connection.transaction(() => new SourceIndexAcquisition(env.index, fieldSha256)
      .nominateWithWitness({ ...input, question_time: day }, admitScope, "original", undefined, undefined,
        undefined, undefined, 0, "allowance", true))();
    expect(ids(capture.result).slice(0, 5)).toEqual(ids(baseline).slice(0, 5));
    expect(ids(capture.result)).toContain("time-only");
    expect(ids(capture.result)).toContain("native-1");
    expect(capture.witness.find(row => row.source.source_id === "time-only")).toMatchObject({
      domain: "calendar_day", residual: true, route: { kind: "lexical", native_rank: 2 }
    });
    expect(capture.result.nominations.find(row => row.source.source_id === "time-only")?.lexical)
      .toEqual([expect.objectContaining({ domain: "calendar_day", rank: 2 })]);
    expectBounded(capture.result, input);
  });
  it("orders original in-window roots, time lexical roots, then native fallback under one allowance", () => {
    const { env, input } = setup();
    const baseline = query(env, input, admitScope);
    expect(ids(baseline)).not.toContain("time-only");
    const preferred = query(env, { ...input, question_time: preference }, admitScope);
    const inWindow = ids(baseline).filter(id => id === "native-0");
    expect(ids(preferred)).toEqual([...inWindow, "time-only", ...ids(baseline).filter(id => id !== "native-0")].slice(0, 16));
    expectBounded(preferred, input);
    expect(preferred.accounting.attempted).toBeLessThan(128);
    expect(preferred.nominations).toHaveLength(16);
    expect(preferred.limitations).toContain("question_time_bounded_preference");
    expect(preferred.resource_refusals).toEqual([]);
    expect(preferred.nominations.find(row => row.source.source_id === "time-only")!.lexical)
      .toEqual([expect.objectContaining({ domain: "question_time", rank: 2 })]);
    const capture = env.database.connection.transaction(() => new SourceIndexAcquisition(env.index, fieldSha256)
      .nominateWithWitness({ ...input, question_time: preference }, admitScope))();
    expect(capture.question_time_order).toEqual(capture.result.nominations.map(row => row.source.root_key));
    expect(capture.witness.find(row => row.source.source_id === "time-only")).toMatchObject({
      domain: "question_time", route: { kind: "lexical", native_rank: 2 } });
    // Filtering must retain the established FTS statistics, not rebuild a per-query corpus.
    const all = env.index.readLexicalCandidates(WORKSPACE, "needle", 128, input.budget);
    const timed = env.index.readLexicalCandidates(WORKSPACE, "needle", 128, input.budget, preference);
    expect(timed.candidates.map(row => row.source.source_id).sort()).toEqual(["native-0", "time-only"]);
    for (const row of timed.candidates) expect(row.lexical.bm25)
      .toBe(all.candidates.find(candidate => candidate.source.root_key === row.source.root_key)!.lexical.bm25);
  });

  it("maps the event window to the recorded domain from its earliest start to the question date", () => {
    const clock = "2023-05-30T18:45:00.000Z";
    expect(recordedQuestionTime({ interpretation_clock: clock, intervals: [{ start: "2023-02-01", end: "2023-02-28" },
      { start: "2023-01-15", end: "2023-01-20" }] })).toEqual({ interpretation_clock: clock,
      intervals: [{ start: "2023-01-15", end: "2023-05-30" }] });
    expect(recordedQuestionTime({ interpretation_clock: clock, intervals: [{ start: "2023-05-27", end: "2023-06-04" }] }))
      .toEqual({ interpretation_clock: clock, intervals: [{ start: "2023-05-27", end: "2023-05-30" }] });
    expect(recordedQuestionTime({ interpretation_clock: clock, intervals: [{ start: "2023-06-03", end: "2023-06-04" }] }))
      .toBeUndefined();
    expect(recordedQuestionTime({ interpretation_clock: clock, intervals: [] })).toBeUndefined();
  });

  it("prefers roots recorded after the event window ends", () => {
    const { env, input } = setup();
    const event = query(env, { ...input, question_time: { ...preference,
      intervals: [{ start: "2020-01-01", end: "2020-01-01" }] } }, admitScope);
    const recorded = query(env, { ...input, question_time: { ...preference,
      intervals: [{ start: "2020-01-01", end: "2026-09-07" }] } }, admitScope);
    expect(ids(event)).toEqual(ids(recorded));
    expect(ids(event)).toContain("native-0");
  });

  it("keeps empty windows and windows after the question clock nomination-identical, including witnesses", () => {
    const { env, input } = setup();
    const acquire = (question_time?: QuestionTimePreference) => env.database.connection.transaction(() =>
      new SourceIndexAcquisition(env.index, fieldSha256).nominateWithWitness({ ...input,
        ...(question_time === undefined ? {} : { question_time }) }, admitScope))();
    const baseline = acquire();
    const empty = acquire({ ...preference, intervals: [] });
    expect(empty).toEqual(baseline);
    const outside = acquire({ ...preference, intervals: [{ start: "2027-01-01", end: "2027-01-02" }] });
    expect(outside.result.nominations).toEqual(baseline.result.nominations);
    expect(outside.witness).toEqual(baseline.witness);
    expect(outside.result.accounting).toEqual(baseline.result.accounting);
    const tight = { ...input, budget: { work_units: baseline.result.resources.work,
      memory_bytes: baseline.result.resources.memory_bytes } };
    expect(ids(query(env, { ...tight, question_time: { ...preference,
      intervals: [{ start: "2027-01-01", end: "2027-01-02" }] } }, admitScope)))
      .toEqual(ids(query(env, tight, admitScope)));
  });

  it("does not increase attempts to recover a denied time root or an exhausted original schedule", () => {
    const { env, input } = setup();
    const denied = query(env, { ...input, question_time: preference }, (_scope, source) =>
      source.source_id === "time-only" ? "denied" : "admitted");
    expect(ids(denied)).not.toContain("time-only");
    expect(ids(denied)).toHaveLength(16);
    expect(denied.accounting.scope_denied).toBeGreaterThan(0);
    expectBounded(denied, input);
    const limited = { ...input, question_time: preference, allowance: { ...input.allowance, max_attempts: 16 } };
    const result = query(env, limited, admitScope);
    expectBounded(result, limited);
    expect(result.accounting.attempted).toBe(16);
    expect(ids(result)).not.toContain("time-only");
  });

  it("reports actual failed SQL separately from no time matches and permits recovery", () => {
    const { env, input } = setup();
    const base = query(env, input, admitScope);
    env.database.connection.exec("ALTER TABLE evidence_capsules RENAME COLUMN retained_source_event_time TO missing_event_time");
    const failed = query(env, { ...input, question_time: preference }, admitScope);
    expect(failed.completion).toBe("partial");
    expect(failed.resource_refusals).toContainEqual({ stage: "nomination", phase: "question_time_read_failed" });
    expect(ids(failed)).toEqual(ids(base));
    env.database.connection.exec("ALTER TABLE evidence_capsules RENAME COLUMN missing_event_time TO retained_source_event_time");
    expect(ids(query(env, { ...input, question_time: preference }, admitScope))).toContain("time-only");
  });

  it("distinguishes valid-empty domain, bounded refusal and invalid input", () => {
    const { env, input } = setup(true);
    const empty = query(env, { ...input, question_time: preference }, admitScope);
    expect(empty.nominations).toEqual([]);
    expect(empty.completion).toBe("complete");
    expect(empty.vector.state?.status).toBe("valid_empty");
    expect(empty.resource_refusals).toEqual([]);
    const limited = env.index.readQuestionTimeDomain(WORKSPACE, preference, [], { work_units: 0, memory_bytes: 0 });
    expect(limited).toMatchObject({ status: "unavailable", reason: "question_time_read_budget" });
    expect(limited.resources.work).toBe(0);
    expect(limited.resources.memory_bytes).toBe(0);
    expect(() => query(env, { ...input, question_time: { ...preference,
      intervals: [{ start: "not-a-day", end: "2020-01-02" }] } }, admitScope)).toThrow();
  });

  it("keeps the original five-slot head in the question-time pool when in-window lexical fills the cap", () => {
    const env = fixture(); opened.push(env);
    const specs = [
      ...Array.from({ length: 16 }, (_, i) => ({ id: `out-${i}`, body: `${"needle ".repeat(20)}a`,
        vectors: [[1, 0, 0]], eventTime: "2020-01-01T12:00:00.000Z" })),
      ...Array.from({ length: 16 }, (_, i) => ({ id: `win-${i}`, body: `needle a ${"noise ".repeat(20)}`,
        vectors: [[0, 1, 0]], eventTime: "2020-01-02T12:00:00.000Z" }))
    ];
    const { config } = publishIndex(env, specs, configuration({ window_bytes: 4096, max_input_tokens: 4096 }));
    const input = queryInput(config, { allowance: { max_attempts: 128, max_roots: 16, max_vector_windows: 4096 } });
    const baseline = query(env, input, admitScope);
    const originalHead = ids(baseline).slice(0, 5);
    expect(originalHead).toHaveLength(5);
    expect(originalHead.every(id => id?.startsWith("out-") === true)).toBe(true);
    const timed = env.index.readLexicalCandidates(WORKSPACE, "needle", 128, input.budget, preference);
    expect(timed.candidates.length).toBeGreaterThanOrEqual(16);
    const preferred = query(env, { ...input, question_time: preference }, admitScope);
    expectBounded(preferred, input);
    expect(preferred.nominations).toHaveLength(16);
    const preferredIds = ids(preferred);
    expect(preferredIds.slice(0, 11).every(id => id?.startsWith("win-") === true)).toBe(true);
    expect(preferredIds.slice(11)).toEqual(originalHead);
    const capture = env.database.connection.transaction(() => new SourceIndexAcquisition(env.index, fieldSha256)
      .nominateWithWitness({ ...input, question_time: preference }, admitScope))();
    expect(capture.question_time_order).toEqual(capture.result.nominations.map(row => row.source.root_key));
    expect(ids(capture.result)).toEqual(preferredIds);
  });

  it("matches auxiliary statement root keys in question-time domain without double-counting admissions or dropping provenance", () => {
    const env = fixture(); opened.push(env);
    const published = publishMessages(env, [{ role: "user", text: "unrelated body" }], "aux-only", WORKSPACE,
      "2020-01-02T12:00:00.000Z", "project");
    publishStatement(env, published, "stmt-1", 0, { statement: { text: "needle a", relation: "fact" } });
    const config = configuration({ window_bytes: 4096, max_input_tokens: 4096 });
    const generation = env.index.begin(env.index.select(WORKSPACE, config));
    env.index.capturePage(WORKSPACE, generation.generation_id, 128, BUDGET);
    for (const source of env.index.listTargets(WORKSPACE, generation.generation_id, null, 128)) {
      if (source.auxiliary === undefined) continue;
      const read = env.index.readDocument(WORKSPACE, generation.generation_id, source.root_key, 65_536, BUDGET);
      if (read.status !== "ready") throw new Error(read.reason);
      const doc = prepareSourceIndexDocument({ source, body: read.body, profile: config.profile }, fieldSha256);
      expect(env.index.writeDocument(WORKSPACE, generation.generation_id, doc, BUDGET).status).toBe("accepted");
      for (const window of doc.windows) {
        env.index.writeVector(WORKSPACE, generation.generation_id, {
          window_id: window.window_id, input_digest: window.content_digest,
          embedding: new Float32Array([-1, 0, 0]), token_count: 2, truncated: false
        });
      }
    }
    env.index.activate(WORKSPACE, generation.generation_id);
    const input = queryInput(config, { allowance: { max_attempts: 128, max_roots: 16, max_vector_windows: 4096 } });
    const capture = env.database.connection.transaction(() => new SourceIndexAcquisition(env.index, fieldSha256)
      .nominateWithWitness({ ...input, question_time: preference }, admitScope))();
    expect(capture.result.nominations).toHaveLength(1);
    expect(capture.result.accounting).toMatchObject({ attempted: 2, admitted: 1, duplicate: 1 });
    expect(capture.result.nominations[0]!.lexical).toHaveLength(2);
    expect(capture.result.nominations[0]!.lexical[1]).toMatchObject({ domain: "question_time", rank: 1 });
  });

  it("retains fallback when time lexical admission runs out of resources", () => {
    const { env, input } = setup();
    const admit = env.index.admitQueryCandidate.bind(env.index);
    vi.spyOn(env.index, "admitQueryCandidate").mockImplementation((source, ...rest) => source.source_id === "time-only"
      ? { status: "resource_limited", reason: "read_budget", phase: "injected_time_admission_refusal",
        resources: { work: 0, memory_bytes: 0, native_bytes: 0, sql_internal_work: "unknown" } }
      : admit(source, ...rest));
    const result = query(env, { ...input, question_time: preference }, admitScope);
    expectBounded(result, input);
    expect(ids(result)).toHaveLength(16);
    expect(ids(result)).not.toContain("time-only");
    expect(result.resource_refusals).toContainEqual({ stage: "admission", phase: "injected_time_admission_refusal" });
  });

  it("exposes the contiguous joint-lane original prefix computed from unrestricted native lanes", () => {
    const { env, input } = setup();
    const acquisition = new SourceIndexAcquisition(env.index, fieldSha256);
    const unrestricted = env.database.connection.transaction(() =>
      acquisition.captureNative(input, admitScope, "original", false, "dual"))();
    const expected = agreedQuestionTimeHeadPrefix(
      unrestricted.result.nominations.map(row => [sourceIndexNativeRootKey(row.source), row] as const),
      unrestricted.lexical, unrestricted.vector);
    const capture = env.database.connection.transaction(() =>
      acquisition.nominateWithWitness({ ...input, question_time: preference }, admitScope))();
    expect(capture.question_time_order).toEqual(capture.result.nominations.map(row => row.source.root_key));
    if (expected.length === 0) expect(capture).not.toHaveProperty("question_time_agreed_prefix");
    else expect(capture.question_time_agreed_prefix).toEqual(expected);
  });
});

describe("contiguous joint-lane original prefix", () => {
  const cand = (key: string) => ({ source: { root_key: key } as SourceIndexTarget });
  const original = (...keys: string[]) => keys.map(key => [key, {}] as const);
  it("protects orig[0..1] when both lexical and vector prefixes stay inside H_0", () => {
    expect(agreedQuestionTimeHeadPrefix(original("o0", "o1", "o2", "o3", "o4"),
      ["o0", "o1", "out", "o2"].map(cand), ["o1", "o0", "o2", "out"].map(cand))).toEqual(["o0", "o1"]);
  });
  it("stops at a gap so lexical #1 / vector #17 leaves the prefix empty", () => {
    const lexical = ["o0", "out", "o1"].map(cand);
    const vector = ["o1", ...Array.from({ length: 15 }, (_, i) => `v${i}`), "o0"].map(cand);
    expect(agreedQuestionTimeHeadPrefix(original("o0", "o1", "o2", "o3", "o4"), lexical, vector)).toEqual([]);
  });
  it("is empty when the vector lane is unavailable", () => {
    expect(agreedQuestionTimeHeadPrefix(original("o0", "o1"), ["o0", "o1"].map(cand), [])).toEqual([]);
  });
});

describe("agreed prefix requires unrestricted lane availability", () => {
  it.each(["lexical", "vector"] as const)(
    "omits question_time_agreed_prefix when %s completion is unavailable", lane => {
      const { env, input } = setup();
      const lexical = env.index.readLexicalCandidates.bind(env.index);
      const vector = env.index.readVectorCandidates.bind(env.index);
      vi.spyOn(env.index, "readLexicalCandidates").mockImplementation((...args) => {
        const page = lexical(...args);
        return lane === "lexical" ? { ...page, completion: "unavailable", reason: "native_query_failed" } : page;
      });
      vi.spyOn(env.index, "readVectorCandidates").mockImplementation((...args) => {
        const page = vector(...args);
        return lane === "vector" ? { ...page, completion: "unavailable", reason: "native_query_failed" } : page;
      });
      const capture = env.database.connection.transaction(() => new SourceIndexAcquisition(env.index, fieldSha256)
        .nominateWithWitness({ ...input, question_time: preference }, admitScope))();
      expect(capture.result[lane].completion).toBe("unavailable");
      expect(capture).not.toHaveProperty("question_time_agreed_prefix");
    });
});
