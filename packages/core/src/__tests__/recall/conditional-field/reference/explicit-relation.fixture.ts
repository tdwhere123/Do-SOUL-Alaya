import { QueryInterpretationProposalSchema } from "@do-soul/alaya-protocol";
import { digestOriginalQuery } from "../../../../recall/conditional-field/query/compile-query-identity.js";
import { QUERY_PROPOSAL_CORE_PRODUCER_ID } from "../../../../recall/conditional-field/query/query-proposal-producer-registry.js";

export const RELATION_QUERY = "find observed_log from x to y";

export function explicitRelationProposal(query: string) {
  return QueryInterpretationProposalSchema.parse({
    schema_version: 1,
    producer_id: QUERY_PROPOSAL_CORE_PRODUCER_ID,
    original_query_digest: digestOriginalQuery(query),
    program: {
      schema_version: 1, kind: "relation", relation_kind: "observed_log",
      source_variable: "x", target_variable: "y", threshold_milligrades: 0, facet_mode: "same_path",
      guard: { schema_version: 1, kind: "query_predicate", variable: "y", time_scope: "none" }
    }
  });
}
