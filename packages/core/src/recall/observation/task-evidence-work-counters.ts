/** Operation counts and inclusive charged work. A fit can include a reduction,
 * so the two work totals can overlap. */
export interface TaskEvidenceWorkCounters {
  reduce_calls: number;
  reduce_cache_hits: number;
  guard_world_evaluations: number;
  identity_partition_calls: number;
  pack_fit_calls: number;
  pack_fit_cache_hits: number;
  reduce_work_units: number;
  pack_work_units: number;
}
