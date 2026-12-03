import { CONDITIONAL_FIELD_SCHEMA_VERSION, ORDINARY_NATIVE_FIELD_RESULT_VERSION,
  type InformationIndex, type QueryInterpretation } from "@do-soul/alaya-protocol";
import { interpretationIdentity } from "../conditional-field/query/compile-query.js";
import { interpretationCoverageFor } from "../conditional-field/reference/interpret-query.js";
import { continuationConsumerIdentity } from "./recall-consumer-compatibility.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";

const RESULT_VERSION = ORDINARY_NATIVE_FIELD_RESULT_VERSION;

export function annotatePublicIndex(
  index: InformationIndex,
  interpretation: QueryInterpretation
): InformationIndex {
  const interpretationId = interpretationIdentity({ interpretation_clock: interpretation.interpretation_clock });
  const coverage = interpretationCoverageFor(interpretation.status, interpretation);
  const completeness = index.completeness.interpretation_coverage === undefined
    ? { ...index.completeness, interpretation_coverage: coverage }
    : index.completeness;
  const continuation = index.continuation === null
    ? null
    : {
      ...index.continuation,
      interpretation_id: index.continuation.interpretation_id ?? interpretationId,
      interpretation_clock: index.continuation.interpretation_clock
        ?? interpretation.interpretation_clock,
      enumeration_policy: index.continuation.enumeration_policy
        ?? interpretation.view.enumeration_policy,
      result_kind_view: index.continuation.result_kind_view
        ?? interpretation.view.result_kind_view,
      ...(index.continuation.authorized_scopes === undefined ? {} : {
        authorized_scopes: index.continuation.authorized_scopes
      }),
      ...(index.continuation.cap_contracts === undefined && interpretation.view.cap_contracts === undefined
        ? {}
        : { cap_contracts: index.continuation.cap_contracts ?? interpretation.view.cap_contracts }),
      ...(index.continuation.claim_demands === undefined && interpretation.view.claim_demands === undefined
        ? {}
        : { claim_demands: index.continuation.claim_demands ?? interpretation.view.claim_demands }),
      ...continuationConsumerIdentity(index.continuation, interpretation.view)
    };
  return { ...index, completeness, continuation, interpretation_id: interpretationId,
    as_of: interpretation.interpretation_clock };
}

export function invalidatedPublicIndex(
  interpretation: QueryInterpretation,
  input: ConditionalFieldRecallRequest
): InformationIndex {
  return {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    query_id: interpretation.query_id,
    snapshot_id: interpretation.snapshot_id,
    result_version: RESULT_VERSION,
    entries: [],
    completeness: {
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      logical_index: "invalidated",
      observed_coverage: "invalidated",
      interpretation_coverage: interpretationCoverageFor(interpretation.status, interpretation),
      transport: "invalidated",
      payload: "invalidated",
      representation: "invalidated"
    },
    continuation: null,
    representation: {
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      policy: "construct_index_then_page_then_payload",
      page_budget: input.budget.page_budget,
      identity_tie_break: "serialization"
    }
  };
}
