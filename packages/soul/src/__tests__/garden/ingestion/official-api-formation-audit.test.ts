import { describe, expect, it } from "vitest";
import { createTimeConcernWindowDigest } from "@do-soul/alaya-protocol";
import { auditOfficialApiSignalFormation } from "@do-soul/alaya-soul";
import { OFFICIAL_API_SOURCE_LOCATOR_CONTRACT_VERSION } from
  "../../../garden/triage/grounding/source-locator.js";
import { withOpenSemanticFactorGraph } from "./compute-provider-fixtures.js";

const CREATED_AT = "2026-07-17T00:00:00.000Z";
const SOURCE_OBSERVED_AT = "2026-07-16T12:00:00.000Z";

const validSignal = withOpenSemanticFactorGraph({
  signal_kind: "potential_claim",
  object_kind: "decision",
  confidence: 0.7,
  matched_text: "We decided to ship on Friday."
});

function auditInput(overrides: Partial<Parameters<typeof auditOfficialApiSignalFormation>[0]> = {}) {
  return {
    raw_json: JSON.stringify({ signals: [validSignal, {}] }),
    turn_content: "We decided to ship on Friday.",
    allow_legacy_single_user_source: true,
    workspace_id: "workspace-1",
    run_id: "run-1",
    surface_id: "surface-1",
    created_at: CREATED_AT,
    source_observed_at: SOURCE_OBSERVED_AT,
    signal_id_for: (index: number) => `audit-${index}`,
    ...overrides
  };
}

describe("auditOfficialApiSignalFormation", () => {
  it("accounts for every strict-envelope element through a terminal disposition", () => {
    const result = auditOfficialApiSignalFormation(auditInput());

    expect(result.mode).toBe("strict");
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).toMatchObject({
      index: 0,
      disposition: "admitted",
      stage: "formation",
      reason: "formed",
      temporal_projection_audit: {
        status: "unavailable",
        reason: "temporal_projection_missing"
      },
      signal: {
        signal_id: "audit-0",
        created_at: CREATED_AT,
        signal_kind: "potential_claim",
        object_kind: "decision",
        raw_payload: {
          temporal_projection_audit: {
            status: "unavailable",
            reason: "temporal_projection_missing"
          }
        }
      }
    });
    expect(result.entries[1]).toEqual({
      index: 1,
      disposition: "invalid",
      stage: "parse",
      reason: "entry_schema_invalid"
    });
  });

  it("forms a time concern from an explicit source calendar date", () => {
    const text = "We decided on 2026-07-13.";
    const datedSignal = withOpenSemanticFactorGraph({ ...validSignal, matched_text: text });
    const result = auditOfficialApiSignalFormation(auditInput({
      raw_json: JSON.stringify({ signals: [datedSignal] }),
      turn_content: text
    }));

    expect(result.entries[0]).toMatchObject({
      disposition: "admitted",
      signal: {
        raw_payload: {
          time_concern: {
            matched_text: "2026-07-13",
            window_digest: createTimeConcernWindowDigest(
              "2026-07-13T00:00:00.000Z",
              "2026-07-13T23:59:59.999Z"
            )
          },
          time_concern_projection_audit: {
            status: "formed",
            reason: "source_temporal_term_verified"
          }
        }
      }
    });
  });

  it("admits a relative source statement without deriving a calendar window", () => {
    const text = "We decided yesterday.";
    const relativeSignal = withOpenSemanticFactorGraph({
      ...validSignal,
      matched_text: text
    });
    const result = auditOfficialApiSignalFormation(auditInput({
      raw_json: JSON.stringify({ signals: [relativeSignal] }),
      turn_content: text
    }));

    expect(result.entries[0]).toMatchObject({
      disposition: "admitted",
      signal: {
        raw_payload: {
          matched_text: text,
          time_concern_projection_audit: {
            status: "unavailable",
            reason: "event_time_unavailable"
          }
        }
      }
    });
    expect(result.entries[0]?.signal?.raw_payload).not.toHaveProperty("time_concern");
    expect(result.entries[0]?.signal?.raw_payload).not.toHaveProperty("temporal_projection");
  });

  it("uses salvage accounting when the envelope is malformed but complete elements remain", () => {
    const malformedEnvelope =
      `{"signals":[${JSON.stringify(validSignal)},${JSON.stringify({ signal_kind: "unsupported" })}`;

    const result = auditOfficialApiSignalFormation(auditInput({ raw_json: malformedEnvelope }));

    expect(result.mode).toBe("salvage");
    expect(result.entries).toMatchObject([
      { index: 0, disposition: "admitted", stage: "formation", reason: "formed" },
      { index: 1, disposition: "invalid", stage: "parse", reason: "entry_schema_invalid" }
    ]);
  });

  it("accounts for a truncated salvage element instead of silently omitting it", () => {
    const malformedEnvelope =
      `{"signals":[${JSON.stringify(validSignal)},{"signal_kind":"potential_claim"`;

    const result = auditOfficialApiSignalFormation(auditInput({ raw_json: malformedEnvelope }));

    expect(result.entries).toMatchObject([
      { index: 0, disposition: "admitted", stage: "formation", reason: "formed" },
      { index: 1, disposition: "invalid", stage: "parse", reason: "salvage_element_truncated" }
    ]);
  });

  it("defers strict-envelope elements outside the production 64-signal cap", () => {
    const raw_json = JSON.stringify({
      signals: Array.from({ length: 65 }, () => validSignal)
    });

    const result = auditOfficialApiSignalFormation(auditInput({ raw_json }));

    expect(result.entries).toHaveLength(65);
    expect(result.entries[63]).toMatchObject({ disposition: "admitted", reason: "formed" });
    expect(result.entries[64]).toEqual({
      index: 64,
      disposition: "deferred",
      stage: "parse",
      reason: "signal_limit_exceeded"
    });
  });

  it("defers parsed elements when cache replay requires source observation", () => {
    const { source_observed_at: _sourceObservedAt, ...withoutSourceObservation } = auditInput({
      raw_json: JSON.stringify({ signals: [validSignal] })
    });

    const result = auditOfficialApiSignalFormation({
      ...withoutSourceObservation,
      require_source_observed_at: true
    });

    expect(result.entries).toEqual([
      {
        index: 0,
        disposition: "deferred",
        stage: "source_observation",
        reason: "source_observed_at_missing"
      }
    ]);
  });

  it("reports ungrounded parsed elements as rejected", () => {
    const result = auditOfficialApiSignalFormation(auditInput({
      raw_json: JSON.stringify({
        signals: [{ ...validSignal, matched_text: "Call me Ash." }]
      })
    }));

    expect(result.entries[0]).toMatchObject({
      index: 0,
      disposition: "rejected",
      stage: "grounding",
      reason: expect.any(String)
    });
  });

  it("forms a grounded candidate while preserving graph projection failure", () => {
    const { semantic_factor_graph: _graph, ...withoutGraph } = validSignal;
    const result = auditOfficialApiSignalFormation(auditInput({
      raw_json: JSON.stringify({ signals: [withoutGraph] })
    }));

    expect(result.entries[0]).toMatchObject({
      disposition: "admitted",
      stage: "formation",
      reason: "formed",
      semantic_factor_graph_projection: {
        status: "unavailable",
        reason: "semantic_factor_graph_missing"
      },
      signal: {
        raw_payload: {
          semantic_factor_graph_projection: {
            status: "unavailable",
            reason: "semantic_factor_graph_missing"
          }
        }
      }
    });
    expect(result.entries[0]?.signal?.raw_payload).not.toHaveProperty(
      "semantic_factor_graph"
    );
  });

  it("rejects graphless entries when the frozen contract requires OSF", () => {
    const { semantic_factor_graph: _graph, ...withoutGraph } = validSignal;
    const result = auditOfficialApiSignalFormation(auditInput({
      raw_json: JSON.stringify({ signals: [withoutGraph] }),
      require_semantic_factor_graph: true
    }));

    expect(result.entries[0]).toEqual({
      index: 0,
      disposition: "invalid",
      stage: "parse",
      reason: "semantic_factor_graph_required",
      semantic_factor_graph_projection: {
        status: "unavailable",
        reason: "semantic_factor_graph_missing"
      }
    });
  });

  it("preserves the exact projection reason when grounding removes a valid graph", () => {
    const graph = validSignal.semantic_factor_graph as {
      readonly factors: readonly Readonly<Record<string, unknown>>[];
    };
    const result = auditOfficialApiSignalFormation(auditInput({
      raw_json: JSON.stringify({
        signals: [{
          ...validSignal,
          semantic_factor_graph: {
            ...graph,
            factors: graph.factors.map((factor) => ({
              ...factor,
              surface: "Call me Ash.",
              semantic_identity: "call"
            }))
          }
        }]
      })
    }));

    expect(result.entries[0]).toMatchObject({
      disposition: "admitted",
      semantic_factor_graph_projection: {
        status: "rejected",
        reason: "semantic_factor_graph_not_source_grounded"
      },
      signal: {
        raw_payload: {
          semantic_factor_graph_projection: {
            status: "rejected",
            reason: "semantic_factor_graph_not_source_grounded"
          }
        }
      }
    });
  });

  it("retains graph projection failure when grounding rejects the candidate", () => {
    const result = auditOfficialApiSignalFormation(auditInput({
      raw_json: JSON.stringify({
        signals: [{
          ...validSignal,
          matched_text: "Call me Ash.",
          semantic_factor_graph: {}
        }]
      })
    }));

    expect(result.entries[0]).toMatchObject({
      disposition: "rejected",
      stage: "grounding",
      semantic_factor_graph_projection: {
        status: "rejected",
        reason: "semantic_factor_graph_invalid_shape"
      }
    });
  });

  it("rejects timing and locator-trust failures before grounding", () => {
    const created = auditOfficialApiSignalFormation(auditInput({
      created_at: "not-a-timestamp",
      raw_json: JSON.stringify({
        signals: [{ ...validSignal, matched_text: "Call me Ash." }]
      })
    }));
    expect(created.entries[0]).toEqual({
      index: 0,
      disposition: "invalid",
      stage: "created_at",
      reason: "created_at_invalid"
    });

    const observed = auditOfficialApiSignalFormation(auditInput({
      source_observed_at: "not-a-timestamp",
      raw_json: JSON.stringify({
        signals: [{ ...validSignal, matched_text: "Call me Ash." }]
      })
    }));
    expect(observed.entries[0]).toEqual({
      index: 0,
      disposition: "invalid",
      stage: "source_observation",
      reason: "source_observed_at_invalid"
    });

    const locator = auditOfficialApiSignalFormation(auditInput({
      raw_json: JSON.stringify({
        signals: [withOpenSemanticFactorGraph({
          ...validSignal,
          source_locator: {
            contract_version: OFFICIAL_API_SOURCE_LOCATOR_CONTRACT_VERSION,
            kind: "assertion_catalog",
            assertion_id: 1
          }
        })]
      }),
      allow_legacy_single_user_source: true
    }));
    expect(locator.entries[0]).toEqual({
      index: 0,
      disposition: "rejected",
      stage: "grounding",
      reason: "source_locator_messages_missing"
    });
  });

  it("grounds locator-less legacy turns on trimmed content, not surrounding whitespace", () => {
    const turn = "We decided to ship on Friday.";
    const result = auditOfficialApiSignalFormation(auditInput({
      raw_json: JSON.stringify({ signals: [validSignal] }),
      turn_content: ` \n${turn}\n `,
      allow_legacy_single_user_source: true
    }));
    expect(result.entries[0]).toMatchObject({
      disposition: "admitted",
      stage: "formation",
      reason: "formed",
      signal: {
        signal_id: "audit-0",
        created_at: CREATED_AT
      }
    });
    expect(result.entries[0]?.signal?.raw_payload.full_turn_content).toBe(
      "User: We decided to ship on Friday."
    );
  });

  it("forms locator-bound material from the message corpus through candidate construction", () => {
    const locator = {
      contract_version: OFFICIAL_API_SOURCE_LOCATOR_CONTRACT_VERSION,
      kind: "assertion_catalog" as const,
      assertion_id: 1
    };
    const messages = [{
      role: "user" as const,
      content: "I own a blue bicycle.",
      message_id: "message-1"
    }];
    const rejected = auditOfficialApiSignalFormation(auditInput({
      raw_json: JSON.stringify({
        signals: [withOpenSemanticFactorGraph({
          ...validSignal,
          matched_text: "We decided to ship on Friday.",
          source_locator: locator
        })]
      }),
      turn_content: "We decided to ship on Friday.",
      turn_messages: messages
    }));
    expect(rejected.entries[0]).toMatchObject({
      disposition: "rejected",
      stage: "grounding"
    });

    const admitted = auditOfficialApiSignalFormation(auditInput({
      raw_json: JSON.stringify({
        signals: [withOpenSemanticFactorGraph({
          ...validSignal,
          matched_text: "I own a blue bicycle.",
          source_locator: locator
        })]
      }),
      turn_content: "  We decided to ship on Friday.  ",
      turn_messages: messages
    }));
    expect(admitted.entries[0]).toMatchObject({
      disposition: "admitted",
      stage: "formation",
      reason: "formed",
      signal: {
        signal_id: "audit-0",
        created_at: CREATED_AT,
        raw_payload: {
          source_locator: { assertion_id: 1 },
          source_assertion: "I own a blue bicycle.",
          source_grounding: { status: "grounded" }
        }
      }
    });
    expect(admitted.entries[0]?.signal?.raw_payload.full_turn_content).toBe(
      "User: I own a blue bicycle."
    );
    expect(admitted.entries[0]?.signal?.raw_payload.turn_content_excerpt).toContain(
      "I own a blue bicycle."
    );
    expect(String(admitted.entries[0]?.signal?.raw_payload.full_turn_content))
      .not.toContain("Friday");
  });

  it("keeps late candidate formation failure distinct from grounding rejection", () => {
    const result = auditOfficialApiSignalFormation(auditInput({
      workspace_id: "",
      raw_json: JSON.stringify({ signals: [validSignal] })
    }));
    expect(result.entries[0]).toEqual({
      index: 0,
      disposition: "invalid",
      stage: "formation",
      reason: "candidate_signal_invalid"
    });
  });
});
