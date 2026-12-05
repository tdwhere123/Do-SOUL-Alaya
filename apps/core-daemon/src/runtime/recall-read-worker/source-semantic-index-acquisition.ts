import { sourceSemanticAcquisitionNotRun, SourceSemanticResourceExhausted, SourceSemanticResourceLedger,
  sourceGoldRootIdentity, sourceIndexNativeRootKey,
  capturePackSourceSemanticAcquisitionForRequest, type SourceSemanticCompactAcquisition, type SourceSemanticAcquisitionPhase,
  packSourceSemanticAcquisition, SourceIndexQueryResourcesSchema, type SourceSemanticAccessProfile,
  type SourceIndexQueryVector, type SourceIndexTarget, type SourceSemanticResourceBudget } from "@do-soul/alaya-protocol";
import {
  CoreError, acquireProfiledSourceIndex, SourceIndexAcquisition, authorizeSemanticScope, fieldContractSha256,
  restrictStatementAssociation, type NativeSourceNomination
} from "@do-soul/alaya-core";
import { SqliteSourceIndexRepository } from "@do-soul/alaya-storage";
import { quoteSemanticSourceObservation } from "./source-recall-source-text.js";
import { SourceSemanticReadBudget } from "../field/source-semantic-read-stores.js";
import type { SourceSemanticReadRuntime } from "./runtime.js";

type Route = Readonly<{ navigation: string; vector: SourceIndexQueryVector }>;
type Allowance = SourceSemanticAcquisitionPhase["allowance"];
type NativeSourceRouteCaptures = Readonly<Partial<Record<"original" | "hint", ReturnType<SourceIndexAcquisition["nominateWithWitness"]>>>>;

/** Original first, then a distinct hint with only the remaining SAME envelope. One canonical
 * quote survives both routes until the observation owner begins that source. No refill.
 * Route receipts retain native ranks/windows independently, including duplicate roots.
 * Catalog admission sees each source-record identity once; root_key is the gold-root authority.
 */
export function acquireSourceSemanticIndex(input: Readonly<{
  runtime: SourceSemanticReadRuntime; workspace: string; navigation: string; authorized: readonly string[] | null;
  meter: SourceSemanticReadBudget; metadataMeter: SourceSemanticReadBudget; vector: SourceIndexQueryVector;
  supplemental?: Route; canonicalBytes: number; sourceCost: (length: number) => SourceSemanticResourceBudget;
}>): { phase: SourceSemanticAcquisitionPhase; nominations: readonly SourceIndexTarget[];
  captures: NativeSourceRouteCaptures; releaseCanonical: () => void } {
  const { meter } = input;
  const captures: Partial<Record<"original" | "hint", ReturnType<SourceIndexAcquisition["nominateWithWitness"]>>> = {};
  const quote = quoteSemanticSourceObservation(input.sourceCost, Math.min(4096, input.canonicalBytes));
  let release: (() => void) | undefined, handedOff = false;
  let phase = sourceSemanticAcquisitionNotRun("canonical_observation_allowance");
  function finish(capture: SourceSemanticAcquisitionPhase, compact: SourceSemanticCompactAcquisition): void;
  function finish(nominations?: readonly SourceIndexTarget[]): ReturnType<typeof acquireSourceSemanticIndex>;
  function finish(value: SourceSemanticAcquisitionPhase | readonly SourceIndexTarget[] = [], compact?: SourceSemanticCompactAcquisition) {
    if (compact !== undefined) {
      // Keep the codec's actual owned capture in the existing side slot. The
      // observation ledger and all receipts continue carrying only compact data.
      phase = value as SourceSemanticAcquisitionPhase; meter.acquisition = compact; return;
    }
    meter.observer?.event("source_index_routes", meter.phase, () => ({ original: phase,
      beyond_observed_prefix: "unknown_not_nomination_limit" }));
    capturePackSourceSemanticAcquisitionForRequest(phase, input.metadataMeter, finish);
    handedOff = true;
    return { phase, captures, nominations: value as readonly SourceIndexTarget[], releaseCanonical: () => release?.() };
  }
  try {
    release = meter.hold(quote);
    const budget = meter.remaining(), attempts = Math.min(128, budget.work_units);
    const allowance = { max_attempts: attempts, max_roots: Math.min(16, attempts),
      max_vector_windows: Math.min(4096, budget.work_units) };
    const repository = new SqliteSourceIndexRepository(input.runtime.database, fieldContractSha256, { captureReadTargets: true });
    const acquisition = new SourceIndexAcquisition(repository, fieldContractSha256);
    const run = (route: Route, remaining: Allowance, invocation: "original" | "hint"): SourceSemanticAcquisitionPhase => {
      if (remaining.max_attempts > 0 && remaining.max_roots > 0) meter.charge(1, 16, "native route capture frame");
      return acquireRoute(acquisition, input.workspace, input.authorized, route, remaining, meter, invocation,
        captured => { captures[invocation] = captured; });
    };
    phase = run(input, allowance, "original");
    const nominations = phase.result?.nominations.map(row => row.source) ?? [];
    const hint = input.supplemental;
    if (hint !== undefined && hint.navigation !== input.navigation) {
      const spent = phase.result; // Native acquisition already owns distinct-root admission.
      const remaining = { max_attempts: Math.max(0, allowance.max_attempts - (spent?.accounting.attempted ?? 0)),
        max_roots: Math.max(0, allowance.max_roots - nominations.length),
        max_vector_windows: Math.max(0, allowance.max_vector_windows - (spent?.vector.inspected_windows ?? 0)) };
      let supplemental = { ...sourceSemanticAcquisitionNotRun("supplemental_route_allowance"),
        allowance: remaining, budget: meter.remaining() };
      // A true cap-zero skip must not look like a later union-reference failure.
      if (remaining.max_attempts === 0 || remaining.max_roots === 0) {
        supplemental = run(hint, remaining, "hint");
      } else {
        try {
          meter.charge(nominations.length, 64 + 16 * nominations.length, "source route union references");
          supplemental = run(hint, remaining, "hint");
        } catch (error) {
          if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
          supplemental = { ...supplemental, reason: error.phase, budget: meter.remaining() };
        }
      }
      // Keep both occurrences in phase evidence; union catalog list is unique by admission identity.
      phase = { ...phase, supplemental: [supplemental] };
      for (const row of supplemental.result?.nominations ?? []) {
        if (nominations.some(existing => existing.source_id === row.source.source_id
          && existing.root_key === row.source.root_key)) continue;
        nominations.push(row.source);
      }
    }
    return finish(nominations);
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted) || phase.status !== "not_run") throw error;
    return finish();
  } finally { if (!handedOff) release?.(); }
}

/** Same native reservation and ledger; only the explicit private producer/profile differs. */
export function acquireProfiledSourceSemanticIndex(input: Parameters<typeof acquireSourceSemanticIndex>[0], profile: SourceSemanticAccessProfile) {
  const { meter } = input;
  const release = meter.hold(quoteSemanticSourceObservation(input.sourceCost, Math.min(4096, input.canonicalBytes)));
  let handedOff = false;
  try {
    const produced = acquireProfiledSourceIndex({ repository: new SqliteSourceIndexRepository(input.runtime.database, fieldContractSha256,
      { captureReadTargets: true }),
      sha256: fieldContractSha256, workspace: input.workspace, original: { navigation: input.navigation, vector: input.vector },
      hint: input.supplemental, profile, budget: meter.remaining(),
      ...(meter.observer === undefined ? {} : { observe: (invocation, capture, kind) =>
        meter.observer?.sourceIndexAcquisition(invocation, meter.phase, capture, kind) }), admitScope: scope => {
        try { authorizeSemanticScope(scope, input.authorized); return "admitted"; } catch { return "denied"; }
      } });
    meter.absorbIndex(produced.phase.result!.resources);
    meter.observer?.event("source_index_routes", meter.phase, () => ({ candidate_phase: produced.phase,
      retained_occurrences: produced.witness, beyond_observed_prefix: "unknown_not_nomination_limit" }));
    meter.acquisition = packSourceSemanticAcquisition(produced.phase, input.metadataMeter);
    input.metadataMeter.retain(produced.witness, "source retained full acquisition witness");
    handedOff = true;
    return { ...produced, releaseCanonical: release };
  } catch (error) {
    if (error instanceof CoreError) {
      const resources = SourceIndexQueryResourcesSchema.safeParse(error.details?.index_resources);
      if (resources.success) meter.absorbIndex(resources.data);
    }
    throw error;
  } finally { if (!handedOff) release(); }
}

/** Native refusal evidence owns outcome/accounting for both preparation and field recall. */
export function sourceSemanticAcquisitionOutcome(result: NonNullable<SourceSemanticAcquisitionPhase["result"]>):
  Pick<SourceSemanticAcquisitionPhase, "status" | "reason" | "accounting"> {
  const failed = result.resource_refusals.some(row => row.phase === "acquisition_failed_unknown_additional_cost");
  return { status: failed ? "failed" : "executed", reason: failed ? "acquisition_failed" : null,
    accounting: failed ? "partial" : "complete" };
}

function acquireRoute(acquisition: SourceIndexAcquisition, workspace: string, authorized: readonly string[] | null,
  route: Route, allowance: Allowance, meter: SourceSemanticReadBudget, invocation: "original" | "hint",
  retain: (captured: ReturnType<SourceIndexAcquisition["nominateWithWitness"]>) => void): SourceSemanticAcquisitionPhase {
  let phase = { ...sourceSemanticAcquisitionNotRun("acquisition_envelope_allowance"), allowance, budget: meter.remaining() };
  if (allowance.max_attempts === 0 || allowance.max_roots === 0) return { ...phase, reason: "shared_nomination_allowance" };
  try {
    // Capture planning is expenditure, unlike the canonical hold. Actual query capture is
    // separately charged by the native owner, including every prepared vector it consumes.
    const quote = SourceIndexAcquisition.quoteEnvelopeAndInputCapture(
      { navigation: route.navigation, vector: route.vector, max_roots: allowance.max_roots },
      meter.remaining(), meter);
    const budget = meter.remaining();
    phase = { ...phase, budget };
    meter.reserve(quote.work_units, quote.memory_bytes, "source acquisition envelope and input capture");
    const observer = meter.observer;
    const captured = acquisition.nominateWithWitness({ workspace_id: workspace, navigation_text: route.navigation,
      vector: route.vector, allowance, budget }, scope => {
        try { authorizeSemanticScope(scope, authorized); return "admitted"; }
        catch { return "denied"; }
      }, invocation, observer === undefined ? undefined : (capture, kind) =>
        observer.sourceIndexAcquisition(invocation, meter.phase, capture, kind));
    const { result } = captured;
    meter.absorbIndex(result.resources);
    retain(captured);
    return { ...phase, ...sourceSemanticAcquisitionOutcome(result), result };
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    return phase;
  }
}

export type NominationCapture = Omit<ReturnType<SourceIndexAcquisition["nominateWithWitness"]>, "witness"> & {
  witness: NativeSourceNomination["witness"];
  task_observations?: NativeSourceNomination["task_observations"];
};

/** The same actual capture is paid either at the late preference choice or after ordinary acquisition. */
export function retainBaseNomination(captured: NativeSourceNomination, meter: SourceSemanticResourceLedger): number {
  const { association: _association, result, witness, ...baseCapture } = captured;
  const phase = "source retained nomination";
  const before = meter.bytes;
  const nominations = result!.nominations;
  const scratch = 64 + (nominations.length + witness.length) * 32;
  meter.charge(1, scratch, phase);
  try {
    // The native capture shares validated target objects across lane hits and
    // the nomination result. Settle each actual target once, then its references.
    const paid = new Set<SourceIndexTarget>();
    const retainSource = (source: SourceIndexTarget) => {
      meter.charge(1, 64, phase); // Source field and array slot.
      if (paid.has(source)) return;
      meter.retain(source, phase);
      paid.add(source);
    };
    meter.retain({ ...baseCapture, result: { ...result!, nominations: [] }, witness: [],
      association: null, retained_bytes: 0, association_retained_bytes: 0,
      acquisition_resources: result!.resources }, phase);
    for (const { source, ...row } of nominations) {
      meter.retain(row, phase);
      retainSource(source);
    }
    for (const { source, ...hit } of witness) {
      meter.retain(hit, phase);
      retainSource(source);
    }
  } finally { meter.bytes += scratch; }
  return before - meter.bytes;
}

/** Frozen captures are already paid; reuse reports their real membership and totals. */
export function nominationFromCaptures(captures: readonly NominationCapture[], sourceId: string | undefined,
  options?: Readonly<{ catalog_positions?: Readonly<Record<string, number>>; charged_by_caller?: true }>): NativeSourceNomination {
  const results = captures.flatMap(row => row.result === null ? [] : [row.result]);
  const witness = captures.flatMap(row => row.witness);
  if (results.length === 0) return { result: null, witness };
  const base = results[0]!;
  const seen = new Set<string>(), nominations = [];
  for (const result of results) for (const row of result.nominations) {
    const key = sourceGoldRootIdentity(row.source.target);
    if (seen.has(key)) continue;
    seen.add(key); nominations.push(row);
  }
  const membership = sourceId === undefined ? { nominations, witness } : {
    nominations: nominations.filter(row => row.source.source_id === sourceId),
    witness: witness.filter(row => row.source.source_id === sourceId)
  };
  const resources = results.reduce((sum, row) => ({
    work: sum.work + row.resources.work, memory_bytes: sum.memory_bytes + row.resources.memory_bytes,
    native_bytes: sum.native_bytes + row.resources.native_bytes, sql_internal_work: "unknown" as const
  }), { work: 0, memory_bytes: 0, native_bytes: 0, sql_internal_work: "unknown" as const });
  const accounting = results.reduce((sum, row) => ({
    attempted: sum.attempted + row.accounting.attempted, admitted: sum.admitted + row.accounting.admitted,
    duplicate: sum.duplicate + row.accounting.duplicate, rejected: sum.rejected + row.accounting.rejected,
    scope_denied: sum.scope_denied + row.accounting.scope_denied,
    native_unknown: sum.native_unknown + row.accounting.native_unknown,
    resource_refused: sum.resource_refused + row.accounting.resource_refused,
    stale: sum.stale + row.accounting.stale, nomination_limit: sum.nomination_limit + row.accounting.nomination_limit
  }), { attempted: 0, admitted: 0, duplicate: 0, rejected: 0, scope_denied: 0, native_unknown: 0,
    resource_refused: 0, stale: 0, nomination_limit: 0 });
  const completion = results.every(row => row.completion === "complete") ? "complete" as const
    : results.some(row => row.completion === "unavailable") ? "unavailable" as const : "partial" as const;
  const digests = {
    original: results[0]!.navigation_digest ?? results.at(-1)!.navigation_digest,
    ...(results.length < 2 || results[1]!.navigation_digest === null ? {}
      : { hint: results[1]!.navigation_digest })
  };
  return {
    result: { ...base, completion, nominations: membership.nominations, accounting, resources,
      resource_refusals: results.flatMap(row => row.resource_refusals),
      limitations: [...new Set(results.flatMap(row => row.limitations))] },
    witness: membership.witness,
    ...(captures[0]?.question_time_order === undefined ? {} : { question_time_order:
      captures[0].question_time_order.filter(key => membership.nominations.some(row => sourceIndexNativeRootKey(row.source) === key)) }),
    ...(captures[0]?.question_time_agreed_prefix === undefined ? {} : { question_time_agreed_prefix:
      captures[0].question_time_agreed_prefix.filter(key => membership.nominations.some(row => sourceIndexNativeRootKey(row.source) === key)) }),
    ...(captures[0]?.task_observations === undefined ? {} : { task_observations: captures[0].task_observations.filter(
      observation => membership.nominations.some(row => sourceGoldRootIdentity(row.source.target)
        === sourceGoldRootIdentity(observation.observation.source))) }),
    ...(captures[0]?.association === undefined ? {} : { association: restrictStatementAssociation(captures[0].association,
      key => membership.nominations.some(row => sourceIndexNativeRootKey(row.source) === key)) }),
    ...(digests.original === null ? {} : { navigation_digests: { original: digests.original,
      ...(digests.hint === undefined ? {} : { hint: digests.hint }) } }),
    ...(options?.catalog_positions === undefined ? {} : { catalog_positions: options.catalog_positions }),
    ...(options?.charged_by_caller === true ? { charged_by_caller: true as const } : {})
  };
}

export function computeBridgeMaxVectorWindows(
  budget: Readonly<{ work_units: number; memory_bytes: number }>,
  effectiveVector: SourceIndexQueryVector,
  evidence: Parameters<typeof import("@do-soul/alaya-core").bindEvidenceDemands>[1],
  hasReadyConditions: boolean
): number {
  let dims = 384;
  if (effectiveVector.status === "available") {
    dims = effectiveVector.profile.dimensions;
  } else {
    const firstAvail = evidence?.find((entry) => entry.vector.status === "available")?.vector;
    if (firstAvail?.status === "available") dims = firstAvail.profile.dimensions;
  }
  const reserveMemory = Math.min(288_000, Math.floor(budget.memory_bytes * 0.5));
  const reserveWork = Math.min(40_000, Math.floor(budget.work_units * 0.4));
  let usableMemory = Math.max(0, budget.memory_bytes - reserveMemory);
  let usableWork = Math.max(0, budget.work_units - reserveWork);
  if (hasReadyConditions) {
    usableMemory = Math.floor(usableMemory / 3);
    usableWork = Math.floor(usableWork / 3);
  }
  const perWindowMemory = Math.max(4_096, 3_072 + dims * 12);
  const perWindowWork = Math.max(1_024, 1_280 + dims * 4);
  return Math.max(1, Math.min(1024, Math.floor(usableMemory / perWindowMemory), Math.floor(usableWork / perWindowWork)));
}
