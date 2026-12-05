import { afterEach, describe, expect, it, vi } from "vitest";
import { recallOptionsForPolicyShape } from "../../../datasets/longmemeval/runner/runner-helpers.js";
import {
  resolveQaDeliveryBudget,
  shouldDedupQaDelivery
} from "../../../datasets/longmemeval/runner/question/runner-question.js";
import { deduplicateQaPassages } from "../../../runs/qa/qa-public-recall.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("recallOptionsForPolicyShape", () => {
  it("defaults to a top-10 recall pool when no diagnostic widening is requested", () => {
    expect(recallOptionsForPolicyShape("chat")).toMatchObject({
      maxResults: 10,
      conflictAwareness: false
    });
  });

  it("widens pool-dump runs to at least 100 candidates", () => {
    vi.stubEnv("ALAYA_BENCH_POOL_DUMP", "/tmp/pool.jsonl");
    expect(recallOptionsForPolicyShape("chat").maxResults).toBe(100);

    vi.stubEnv("ALAYA_BENCH_RECALL_MAXK", "140");
    expect(recallOptionsForPolicyShape("chat").maxResults).toBe(140);

    vi.stubEnv("ALAYA_BENCH_RECALL_MAXK", "40");
    expect(recallOptionsForPolicyShape("chat").maxResults).toBe(100);
  });
});

describe("resolveQaDeliveryBudget", () => {
  it("uses a uniform label-blind budget of 10", () => {
    expect(resolveQaDeliveryBudget()).toEqual({
      deliverK: 10,
      useWideDelivery: false
    });
  });

  it("does not widen on ALAYA_BENCH_QA_WIDE_AGG", () => {
    vi.stubEnv("ALAYA_BENCH_QA_WIDE_AGG", "1");
    expect(resolveQaDeliveryBudget()).toEqual({
      deliverK: 10,
      useWideDelivery: false
    });
  });

  it("lets the global ALAYA_BENCH_QA_DELIVER_K override the whole run", () => {
    vi.stubEnv("ALAYA_BENCH_QA_DELIVER_K", "17");
    expect(resolveQaDeliveryBudget()).toEqual({
      deliverK: 17,
      useWideDelivery: true
    });
  });
});

describe("QA delivery dedup", () => {
  it("stays enabled by default and can be explicitly disabled", () => {
    expect(shouldDedupQaDelivery()).toBe(true);
    vi.stubEnv("ALAYA_BENCH_QA_DEDUP_DELIVERY", "0");
    expect(shouldDedupQaDelivery()).toBe(false);
    vi.stubEnv("ALAYA_BENCH_QA_DEDUP_DELIVERY", "off");
    expect(shouldDedupQaDelivery()).toBe(false);
  });

  it("drops normalized copies of the same object and preserves distinct objects with the same text", () => {
    expect(
      deduplicateQaPassages([
        { objectId: "m1", content: "Alice fixed the violin project." },
        { objectId: "m1", content: " Alice   fixed  the violin project. " },
        { objectId: "m2", content: "Alice fixed the violin project." },
        { objectId: "m3", content: "Bob started the mural project." }
      ])
    ).toEqual([
      { objectId: "m1", content: "Alice fixed the violin project." },
      { objectId: "m2", content: "Alice fixed the violin project." },
      { objectId: "m3", content: "Bob started the mural project." }
    ]);
  });

  it("keeps long same-prefix memories distinct and backfills from deeper unique candidates", () => {
    const sharedPrefix = "A".repeat(240);
    expect(
      deduplicateQaPassages(
        [
          {
            objectId: "m1",
            eventDate: "2026-01-01",
            content: `${sharedPrefix} first distinct ending`
          },
          {
            objectId: "m1",
            eventDate: "2026-01-01",
            content: ` ${sharedPrefix} first distinct ending `
          },
          {
            objectId: "m3",
            eventDate: "2026-01-01",
            content: `${sharedPrefix} second distinct ending`
          },
          {
            objectId: "m4",
            eventDate: "2026-01-02",
            content: "Tail unique memory that should refill the budget."
          }
        ]
      ).slice(0, 3)
    ).toEqual([
      {
        objectId: "m1",
        eventDate: "2026-01-01",
        content: `${sharedPrefix} first distinct ending`
      },
      {
        objectId: "m3",
        eventDate: "2026-01-01",
        content: `${sharedPrefix} second distinct ending`
      },
      {
        objectId: "m4",
        eventDate: "2026-01-02",
        content: "Tail unique memory that should refill the budget."
      }
    ]);
  });

  it("treats identical text on different dates as distinct delivered evidence", () => {
    expect(
      deduplicateQaPassages([
        {
          objectId: "m1",
          eventDate: "2026-01-01",
          content: "Alice visited the museum."
        },
        {
          objectId: "m1",
          eventDate: "2026-02-01",
          content: "Alice visited the museum."
        }
      ])
    ).toEqual([
      {
        objectId: "m1",
        eventDate: "2026-01-01",
        content: "Alice visited the museum."
      },
      {
        objectId: "m1",
        eventDate: "2026-02-01",
        content: "Alice visited the museum."
      }
    ]);
  });
});
