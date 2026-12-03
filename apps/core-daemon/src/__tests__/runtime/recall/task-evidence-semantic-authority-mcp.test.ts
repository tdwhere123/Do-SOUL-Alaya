import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { capableRecallConsumerDeclaration } from "@do-soul/alaya-core";
import { SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { callToolJson, withMcpClient } from "./public-issued-spans-mcp.test-support.js";
import { withIndexedSources } from "./source-semantic-index-acquisition.test-support.js";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterEach(() => {
  expect(isolation.violations).toEqual([]);
  vi.restoreAllMocks();
});
afterAll(() => isolation.restore());

describe("task_evidence single semantic authority over live daemon MCP", () => {
  it("runs bridge_hints, honors max_delivery_bytes > 6000, and disqualifies subject_mismatch and shifted outside_temporal_window", async () => {
    const turnMelanie = "User: Melanie: My necklace was a gift on June 10th.";
    const turnCaroline = "User: Caroline: I went hiking on June 10th.";
    const turnBridge = "User: Melanie: Also my blue bracelet came from the summer fair.";
    await withIndexedSources([
      { id: "turn-melanie", text: turnMelanie, vector: [1, 0, 0] },
      { id: "turn-caroline", text: turnCaroline, vector: [0.95, 0.05, 0] },
      { id: "turn-bridge", text: turnBridge, vector: [0.1, 0.9, 0] }
    ], async (fixture) => await withMcpClient(fixture, async (client) => {
      const baseArgs = {
        ...capableRecallConsumerDeclaration(),
        query: "necklace June 10th",
        response_view: "passage",
        max_results: 4
      };
      const spansPage = SoulRecallPassageResponseSchema.parse(
        await callToolJson(client, "soul.recall", { ...baseArgs, include_issued_spans: true })
      );
      const findSpan = (snippet: string) => {
        const item = spansPage.items.find((row) => row.kind === "source_passage" && row.fragments[0]?.text.includes(snippet));
        if (item?.kind !== "source_passage") throw new Error(`Missing passage for ${snippet}`);
        const span = item.fragments[0]?.issued_spans?.find((s) => s.text.includes(snippet));
        if (span === undefined) throw new Error(`Missing issued span for ${snippet}`);
        return { label: item.label, span };
      };
      const mel = findSpan("My necklace was a gift on June 10th.");
      const car = findSpan("I went hiking on June 10th.");

      const page = SoulRecallPassageResponseSchema.parse(
        await callToolJson(client, "soul.recall", {
          ...baseArgs,
          query_coordinates: {
            question_time: { intervals: [{ start: "2025-01-01", end: "2025-12-31" }] }
          },
          task_evidence: {
            mode: "select",
            max_delivery_bytes: 24_576,
            max_observation_steps: 6,
            bridge_hints: [
              { query_hint: "summer fair blue bracelet", bridge_tokens: ["summer", "fair", "bracelet"] }
            ],
            contract: {
              objective: { kind: "enumerate" },
              subject_requirement: "attributed_match",
              target_subject: "Melanie"
            },
            observation_proposals: [
              {
                observation_id: "obs-mel-shifted-outside",
                delivery_id: spansPage.delivery_id,
                label: mel.label,
                mention_span_id: mel.span.span_id,
                bindings: { holder: "melanie" },
                // CLOCK is 2026-09-18; un-yeared "June 10th" proposed as 2027-06-10 shifts -1yr to 2026-06-10 -> outside 2025 window.
                temporal_reading: {
                  kind: "interval",
                  start_iso: "2027-06-10T00:00:00.000Z",
                  end_iso: "2027-06-10T23:59:59.999Z",
                  time_span_id: mel.span.span_id,
                  caller_time_quote: "June 10th"
                }
              },
              {
                observation_id: "obs-caroline-wrong-holder",
                delivery_id: spansPage.delivery_id,
                label: car.label,
                mention_span_id: car.span.span_id,
                bindings: { holder: "caroline" }
              }
            ]
          }
        })
      );

      expect(page.task_delivery_receipt?.within_wire_budget).toBe(true);
      expect(page.task_delivery_receipt?.resource_vector.max_total_tokens).toBe(24_576);
      expect(page.task_delivery_receipt?.evidence_synthesis?.disqualified_mentions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ observation_id: "obs-mel-shifted-outside", reason: "outside_temporal_window" }),
          expect.objectContaining({ observation_id: "obs-caroline-wrong-holder", reason: "subject_mismatch" })
        ])
      );
      expect(fixture.prepareQuery.mock.calls.some(([arg]) => arg.navigation === "summer fair bracelet")).toBe(true);

      // Latest objective with weekday recurrence_slot must preserve interval dates for as_of_iso cutoff checks (A1.2).
      const latestWeekday = SoulRecallPassageResponseSchema.parse(
        await callToolJson(client, "soul.recall", {
          ...baseArgs,
          task_evidence: {
            mode: "select",
            max_observation_steps: 0,
            contract: {
              objective: { kind: "latest" },
              identity_sort: { kind: "recurrence_slot", projection: "weekday" },
              subject_requirement: "attributed_match",
              target_subject: "Melanie"
            },
            observation_proposals: [
              {
                observation_id: "obs-mel-weekday-latest",
                delivery_id: spansPage.delivery_id,
                label: mel.label,
                mention_span_id: mel.span.span_id,
                bindings: { holder: "melanie", weekday: "Wednesday" },
                temporal_reading: {
                  kind: "interval",
                  start_iso: "2026-06-10T00:00:00.000Z",
                  end_iso: "2026-06-10T23:59:59.999Z",
                  time_span_id: mel.span.span_id,
                  caller_time_quote: "June 10th"
                }
              }
            ]
          }
        })
      );
      expect(latestWeekday.task_delivery_receipt?.evidence_synthesis?.confirmed_components[0]?.effective_iso).toBe("2026-06-10T23:59:59.999Z");
    }));
  });

  it("caps bridge vector windows safely within tight memory_bytes without self-sabotaging into read_budget", async () => {
    const { WS, withIndexedSources } = await import("./source-semantic-index-acquisition.test-support.js");
    const { nominateNativeSources } = await import("../../../runtime/recall-read-worker/observer-operations.js");
    const records = Array.from({ length: 80 }, (_, idx) => ({
      id: `turn-${idx}`,
      text: idx === 79 ? "User: Alice: unique brass telescope discovery" : `User: Bob: routine filler note number ${idx}`,
      vector: idx === 79 ? ([0, 1, 0] as const) : ([1, 0, 0] as const)
    }));
    await withIndexedSources(records, async (fixture) => {
      const nom = nominateNativeSources(
        fixture.database,
        {
          workspaceId: WS,
          query: "brass telescope",
          authorizedScopes: ["project"],
          funding: "request",
          budget: { work_units: 70_000, memory_bytes: 400_000 }
        },
        {
          status: "available",
          profile: fixture.selection.configuration.profile,
          profile_id: fixture.selection.profile_id,
          input_digest: `sha256:${"d".repeat(64)}`,
          embedding: new Float32Array([0, 1, 0])
        },
        undefined,
        "request"
      );
      // Bounded vector scan never self-sabotages into read_budget and finds the lexical+vector hits cleanly.
      expect(nom.result?.vector.reason).not.toBe("read_budget");
      expect(nom.result?.resource_refusals).toEqual([]);
      expect(nom.result?.nominations.length).toBeGreaterThan(0);
    });
  });
});
