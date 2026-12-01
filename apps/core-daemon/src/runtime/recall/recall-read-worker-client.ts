import type { Worker } from "node:worker_threads";
import { SOURCE_SEMANTIC_FIELD_LIBRARY_PROTOCOL_VERSION, indexEntryCacheKey,
  unavailableSourceQueryPreparation, admitSourceSemanticWorkerResultFamily,
  type InformationIndex,
  type SourceSemanticWorkerResult } from "@do-soul/alaya-protocol";
import type {
  ConditionalFieldRecallPort,
  ConditionalFieldExecutionReceipt,
  ConditionalFieldRecallPortResult,
  RecallReadSnapshotPort,
  RecallServiceActiveConstraintsPort
} from "@do-soul/alaya-core";
import type { RecallTemporalProjectionEnsurer } from "./recall-path-readers.js";
import type { RecallPathReadBind } from "./recall-path-read-bind.js";
import type { RecallReadWorkerOperation } from "../recall-read-worker/protocol.js";
import { type WorkerOperationPayload, SourceSemanticsPublicPayloadSchema,
  type SourceSemanticsPublicPayload } from "../recall-read-worker/operation-schemas.js";

import type { SourceSemanticObservationScope } from "./source-semantic-observation.js";

type PreparedQuery = NonNullable<WorkerOperationPayload<"conditionalField.sourceSemantics">["prepared_query"]>;
export type PrepareSourceQuery = (input: Readonly<{ workspace_id: string; navigation: string; supplemental_navigation?: string;
  evidence_statements?: readonly string[]; signal: AbortSignal; remainingMs: () => number }>) => Promise<PreparedQuery>;
export type SourceSemanticsExecutionPort = Readonly<{
  execute(input: SourceSemanticsPublicPayload): Promise<SourceSemanticWorkerResult>;
  withExecutionScope<T>(input: { signal?: AbortSignal; timeoutMs: number },
    work: (phase: () => "waiting" | "preparing" | "dispatched") => Promise<T>): Promise<T>;
  /** Capture/prepare before caller-owned beginDeferred, then execute within that caller's snapshot. */
  withPreparedExecution<T>(input: SourceSemanticsPublicPayload,
    work: (execute: () => Promise<SourceSemanticWorkerResult>) => Promise<T>): Promise<T>;
  /** The ordinary delivery owner returns its final receipt separately from the
   * fitted preparation envelope; protocol null remains absence, not zero work. */
  acknowledge?(preparationId: string, index: InformationIndex, previews: ReadonlyMap<string, string>, signal?: AbortSignal): Promise<ConditionalFieldExecutionReceipt | null>;
  discard?(preparationId: string): Promise<void>;
}>;
import {
  isPathAffinityOperation,
  normalizeRequestTimeoutMs,
  normalizeWorkerCount,
  resolveDefaultWorkerUrl
} from "../recall-read-worker/client-config.js";
import {
  encodeAuthorizedScopesAdmission,
  planTaskObservations,
  reduceTaskEvidence
} from "@do-soul/alaya-core";
import { createDeliverySettlement } from "../recall-read-worker/delivery-settlement.js";
import { RecallReadWorkerLifecycle, type SuccessConsumption } from "./recall-read-worker-lifecycle.js";
import { RecallDeliveryRoutes } from "./recall-delivery-routes.js";
import { semanticLeaseExpiry, sourceSemanticLifetimeNow } from "../recall-read-worker/source-semantic-leases.js";

export interface RecallReadWorkerClient {
  readonly activeConstraintsPort: RecallServiceActiveConstraintsPort;
  readonly readSnapshot: RecallReadSnapshotPort;
  readonly conditionalFieldPort: ConditionalFieldRecallPort;
  readonly sourceSemanticsPort?: SourceSemanticsExecutionPort;
  readonly observeSourceSemantics: SourceSemanticObservationScope;
  ready(): Promise<void>;
  close(): Promise<void>;
}

export function createRecallReadWorkerClient(input: {
  readonly databaseFilename: string;
  readonly pathReadBind?: RecallPathReadBind;
  readonly workerUrl?: URL;
  readonly workerCount?: number;
  readonly requestTimeoutMs?: number;
  readonly prepareTemporalProjection?: RecallTemporalProjectionEnsurer;
  readonly prepareSourceQuery?: PrepareSourceQuery;
  readonly allowDirectSqliteRecallReads?: boolean;
  readonly warn?: (message: string, meta: Record<string, unknown>) => void;
}): RecallReadWorkerClient | null {
  const allowDirect = input.allowDirectSqliteRecallReads === true;
  if (input.databaseFilename === ":memory:") {
    if (!allowDirect) {
      throw new Error("recall read worker cannot use :memory:; set allowDirectSqliteRecallReads");
    }
    input.warn?.(
      "recall read worker degraded to direct sqlite because allowDirectSqliteRecallReads is set",
      { reason: "direct_sqlite_recall_reads", database: ":memory:" }
    );
    return null;
  }

  const workerUrl = input.workerUrl ?? resolveDefaultWorkerUrl();
  if (workerUrl === null) {
    if (!allowDirect) {
      throw new Error("recall read worker script is missing");
    }
    input.warn?.(
      "recall read worker degraded to direct sqlite because allowDirectSqliteRecallReads is set",
      { reason: "direct_sqlite_recall_reads", cause: "worker_script_missing" }
    );
    return null;
  }

  return new WorkerBackedRecallReadClient({ ...input, workerUrl });
}

class WorkerBackedRecallReadClient implements RecallReadWorkerClient {
  private readonly lifecycle: RecallReadWorkerLifecycle;
  private readonly pathReadBind: RecallPathReadBind | undefined;
  private readonly prepareTemporalProjection?: RecallTemporalProjectionEnsurer;
  private readonly deliveryOwners = new RecallDeliveryRoutes();
  private readonly prepareSourceQuery?: PrepareSourceQuery;
  private readyPromise: Promise<void> | null = null;
  public readonly readSnapshot: RecallReadSnapshotPort;

  public readonly activeConstraintsPort: RecallServiceActiveConstraintsPort = {
    readBounded: async (params) => await this.request("constraints.readBounded", params),
    findActiveConstraints: async ({ workspaceId, cap, asOf }) =>
      await this.request("constraints.findActive", { workspaceId, cap, asOf })
  };

  public readonly conditionalFieldPort: ConditionalFieldRecallPort = {
    withPreparedExecution: async (input, execute, signal) => this.lifecycle.withinDeadline("conditionalField.recall", async () => {
      const captured = structuredClone(input);
      if (captured.continuation != null || captured.cancelled || captured.result_kind_view === "memory_only") return execute(captured);
      const reason = this.lifecycle.snapshotHasBegun() ? "snapshot_already_begun"
        : this.prepareSourceQuery === undefined ? "embedding_preparation_unwired" : undefined;
      let prepared: PreparedQuery;
      if (reason !== undefined) prepared = { receipt: unavailableSourceQueryPreparation(reason),
        vector: { status: "unavailable", reason } };
      else {
        const deadline = this.lifecycle.preparationDeadline();
        // Proposal admission happens later; the worker uses these vectors only for the admitted exact texts.
        const statements = captured.interpretation_proposal?.evidence_conditions?.map(condition => condition.statement);
        prepared = await this.lifecycle.beforeSnapshotPreparation(async () => {
          const base = await this.prepareSourceQuery!({
            workspace_id: captured.workspace_id, navigation: captured.query_text,
            ...(statements === undefined ? {} : { evidence_statements: statements }),
            signal: deadline.signal, remainingMs: () => deadline.remainingMs() });
          const bridgeQueries = extractInitialBridgeQueries(captured);
          if (bridgeQueries.length === 0) return base;
          const bridgeRoutes: Record<string, { vector: PreparedQuery["vector"]; receipt: PreparedQuery["receipt"] }> = {};
          for (const bridgeQuery of bridgeQueries) {
            if (deadline.signal.aborted || deadline.remainingMs() <= 0) break;
            if (bridgeQuery === captured.query_text) continue;
            const preparedBridge = await this.prepareSourceQuery!({
              workspace_id: captured.workspace_id, navigation: bridgeQuery,
              signal: deadline.signal, remainingMs: () => deadline.remainingMs() });
            bridgeRoutes[bridgeQuery] = { vector: preparedBridge.vector, receipt: preparedBridge.receipt };
          }
          return Object.keys(bridgeRoutes).length === 0 ? base : { ...base, bridge_routes: bridgeRoutes };
        });
        deadline.check();
      }
      return execute({ ...captured, prepared_query: prepared });
    }, signal),
    acknowledge: async (preparationId, index, previews, signal, passageEnrichment, passageProjection) => {
      return await this.lifecycle.withinDeadline("conditionalField.acknowledge", async () =>
        await this.lifecycle.request("conditionalField.acknowledge", {
          preparation_id: preparationId,
          issued_entry_ids: index.entries.map(indexEntryCacheKey),
          previews: Object.fromEntries(previews),
          ...(passageEnrichment === undefined ? {} : { passage_enrichment: passageEnrichment }),
          ...(passageProjection === undefined ? {} : { passage_projection: passageProjection })
        }, undefined, this.deliveryOwner(preparationId)), signal);
    },
    discard: async preparationId => {
      const owner = this.deliveryOwners.get(preparationId);
      if (owner !== undefined) await this.lifecycle.discardDelivery(preparationId, owner);
      this.deliveryOwners.delete(preparationId);
    },
    recall: async (input) => {
      const preferred = input.continuation == null ? undefined : this.deliveryOwners.get(input.continuation.continuation_id);
      return await this.lifecycle.withinDeadline("conditionalField.recall", async () =>
        await this.lifecycle.isolate(async () => {
          const worker = this.lifecycle.pinnedWorker()!;
          const parsed = await this.lifecycle.request<ConditionalFieldRecallPortResult>("conditionalField.recall", {
            ...input,
            authorized_scopes: encodeAuthorizedScopesAdmission(input.authorized_scopes)
          });
          for (const key of [parsed.preparation_id, parsed.index.continuation?.continuation_id]) {
            if (key !== undefined) this.deliveryOwners.set(key, worker);
          }
          return parsed;
        }, preferred, 0));
    }
  };

  public constructor(input: {
    readonly databaseFilename: string;
    readonly pathReadBind?: RecallPathReadBind;
    readonly workerUrl: URL;
    readonly workerCount?: number;
    readonly requestTimeoutMs?: number;
    readonly prepareTemporalProjection?: RecallTemporalProjectionEnsurer;
    readonly prepareSourceQuery?: PrepareSourceQuery;
    readonly warn?: (message: string, meta: Record<string, unknown>) => void;
  }) {
    this.pathReadBind = input.pathReadBind;
    if (this.pathReadBind === "temporal" && input.prepareTemporalProjection === undefined) {
      throw new Error("selected temporal recall worker requires parent projection preparation");
    }
    this.prepareTemporalProjection = input.prepareTemporalProjection;
    this.prepareSourceQuery = input.prepareSourceQuery;
    this.lifecycle = new RecallReadWorkerLifecycle({
      ...input,
      workerCount: normalizeWorkerCount(input.workerCount),
      requestTimeoutMs: normalizeRequestTimeoutMs(input.requestTimeoutMs),
      onRetentionRemoved: (worker, handles) => {
        for (const handle of handles) if (this.deliveryOwners.get(handle) === worker) this.deliveryOwners.delete(handle);
      },
      onUnavailable: (worker) => {
        for (const [handle, owner] of this.deliveryOwners) {
          if (owner === worker) this.deliveryOwners.delete(handle);
        }
        this.readyPromise = null;
      }
    });
    this.readSnapshot = {
      ...this.lifecycle.readSnapshot,
      isolate: async (work, affinity) => {
        const owner = affinity === undefined ? undefined : this.deliveryOwners.get(affinity);
        return await this.lifecycle.isolate(work,
          owner !== undefined && this.lifecycle.isAvailable(owner) ? owner : undefined);
      }
    };
  }

  public readonly observeSourceSemantics: SourceSemanticObservationScope = async (options, work) =>
    await this.lifecycle.observeSourceSemantics(options, work);

  public readonly sourceSemanticsPort: SourceSemanticsExecutionPort = {
    withExecutionScope: async (input, work) => await this.lifecycle.executionScope(input, work),
    execute: async input => admitSourceSemanticWorkerResultFamily(await this.withPreparedSourceExecution(input, execute => execute()), false),
    withPreparedExecution: async (input, work) => await this.withPreparedSourceExecution(input,
      execute => work(async () => admitSourceSemanticWorkerResultFamily(await execute(), false))),
    acknowledge: async (preparationId, index, previews, signal) => {
      const settlement = createDeliverySettlement(signal);
      try {
        // Caller cancellation arbitrates at the prepared owner. Racing this RPC
        // against the signal would lose the committed-vs-cancelled outcome.
        return await this.lifecycle.request<ConditionalFieldExecutionReceipt | null>("conditionalField.acknowledge", { preparation_id: preparationId,
          issued_entry_ids: index.entries.map(indexEntryCacheKey), settlement: settlement.buffer,
          previews: Object.fromEntries(previews) }, undefined, this.deliveryOwner(preparationId));
      } finally { settlement.dispose(); }
    },
    discard: async preparationId => {
      const owner = this.deliveryOwners.get(preparationId);
      if (owner !== undefined && this.lifecycle.isAvailable(owner)) {
        await this.lifecycle.request("conditionalField.discard", { preparation_id: preparationId }, undefined, owner);
      }
      this.deliveryOwners.delete(preparationId);
    }
  };

  private async withPreparedSourceExecution<T>(input: SourceSemanticsPublicPayload,
    work: (execute: () => Promise<SourceSemanticWorkerResult>) => Promise<T>): Promise<T> {
    return await this.lifecycle.withinDeadline("conditionalField.sourceSemantics", async () => {
      // Synchronous whole-input capture precedes binding, worker acquisition and caller beginDeferred.
      const captured = SourceSemanticsPublicPayloadSchema.parse(structuredClone(input));
      const request = captured.request;
      const handle = request.kind === "reason" ? request.query_handle
        : request.kind === "recall" ? request.continuation?.continuation_id ?? request.query_handle
        : request.kind === "prepare_query" ? request.continuation_handle ?? request.source_handle
        : request.kind === "validate_source" ? request.source_handle : undefined;
      const initial = request.kind === "prepare_query" ? request.source_handle === undefined &&
        request.continuation_handle === undefined && request.source_preview_extents === undefined
        : request.kind === "recall" && request.query_handle === undefined && request.continuation === undefined;
      let prepared: PreparedQuery | undefined;
      if (initial && (request.kind === "prepare_query" || request.kind === "recall") && request.access_policy !== "canonical-v1") {
        const reason = this.lifecycle.snapshotHasBegun() ? "snapshot_already_begun" :
          this.prepareSourceQuery === undefined ? "embedding_preparation_unwired" : undefined;
        const navigation = request.original_query!;
        const hint = request.kind === "prepare_query" && request.access_hint !== navigation ? request.access_hint : undefined;
        if (reason !== undefined) {
          // No preparation ran: preserve unknown digest/profile rather than synthesizing a ready binding.
          const unavailable = { receipt: unavailableSourceQueryPreparation(reason), vector: { status: "unavailable" as const, reason } };
          prepared = { ...unavailable, ...(hint === undefined ? {} : { supplemental: unavailable }) };
        } else {
          const deadline = this.lifecycle.preparationDeadline();
          prepared = await this.lifecycle.beforeSnapshotPreparation(() => this.prepareSourceQuery!({ workspace_id: captured.workspace_id,
            navigation, ...(hint === undefined ? {} : { supplemental_navigation: hint }),
            signal: deadline.signal, remainingMs: () => deadline.remainingMs() }));
          deadline.check();
        }
      }
      let executed = false;
      return await work(async () => {
        if (executed) throw new Error("captured Source execution can only be dispatched once");
        executed = true;
        this.lifecycle.preparationDeadline().check();
        const owner = handle === undefined ? undefined : this.deliveryOwner(handle);
        return await this.lifecycle.isolate(async () => {
          const worker = this.lifecycle.pinnedWorker()!;
          const native = await this.lifecycle.request<SourceSemanticWorkerResult>(
            "conditionalField.sourceSemantics", { ...captured,
              ...(prepared === undefined ? {} : { prepared_query: prepared }) });
          admitSourceSemanticWorkerResultFamily(native, false);
          const issued = native.kind === "prepare_source" ? native.source_handle
            : native.kind === "prepare_query" ? native.query_handle : undefined;
          const lifetimeNow = sourceSemanticLifetimeNow(captured);
          const routeDeadline = Date.now() + Math.max(0,
            Date.parse(semanticLeaseExpiry(lifetimeNow, captured.expires_at)) - Date.parse(lifetimeNow));
          if (issued !== undefined) this.deliveryOwners.set(issued, worker, routeDeadline);
          if (native.kind === "prepare_query" && native.continuation_handle !== undefined) this.deliveryOwners.set(native.continuation_handle, worker, routeDeadline);
          if (native.kind === "recall") {
            this.deliveryOwners.set(native.delivery_id, worker, routeDeadline);
            if (native.protocol_version === SOURCE_SEMANTIC_FIELD_LIBRARY_PROTOCOL_VERSION
              && native.preparation_id !== undefined) this.deliveryOwners.set(native.preparation_id, worker, routeDeadline);
            if (native.index.continuation !== null) this.deliveryOwners.set(native.index.continuation.continuation_id, worker, routeDeadline);
          }
          return native;
        }, owner);
      });
    });
  }

  public async ready(): Promise<void> {
    if (this.readyPromise === null) {
      const pending = this.lifecycle.request("ready", {}).then(() => undefined);
      this.readyPromise = pending;
      pending.catch(() => {
        if (this.readyPromise === pending) this.readyPromise = null;
      });
    }
    await this.readyPromise;
  }

  public async close(): Promise<void> {
    try { await this.lifecycle.close(); }
    finally { this.deliveryOwners.clear(); }
  }

  private async request<T = unknown>(
    operation: RecallReadWorkerOperation,
    payload: unknown
  ): Promise<T> {
    return await this.dispatch<T>(operation, payload);
  }

  private async dispatch<T>(
    operation: RecallReadWorkerOperation,
    payload: unknown,
    consumeSuccess?: (value: unknown) => SuccessConsumption
  ): Promise<T> {
    return await this.lifecycle.withinDeadline(operation, async () => {
      if (this.pathReadBind === "temporal" && isPathAffinityOperation(operation)) {
        const asOf = (payload as { readonly asOf?: string }).asOf;
        await this.prepareTemporalProjection?.(asOf === undefined ? {} : { asOf });
      }
      return await this.lifecycle.request<T>(operation, payload, consumeSuccess);
    });
  }

  private deliveryOwner(preparationId: string): Worker {
    const owner = this.deliveryOwners.get(preparationId);
    if (owner === undefined || !this.lifecycle.isAvailable(owner)) throw new Error("Recall delivery worker unavailable");
    return owner;
  }
}

const MAX_PREPREPARED_BRIDGE_QUERIES = 8;
const BRIDGE_TOKEN_RE = /\p{Script=Han}+|[\p{L}\p{N}]+/gu;
const BRIDGE_HAN_RE = /\p{Script=Han}/u;
const BRIDGE_DIGIT_RE = /\p{N}/u;

function tokenizeBridgeText(text: string): readonly string[] {
  return (text.normalize("NFC").match(BRIDGE_TOKEN_RE) ?? [])
    .map((token) => token.toLowerCase())
    .filter((token) => token.length >= 2 || BRIDGE_HAN_RE.test(token) || BRIDGE_DIGIT_RE.test(token));
}

function goalBridgeTokens(
  goal: NonNullable<NonNullable<Parameters<NonNullable<ConditionalFieldRecallPort["withPreparedExecution"]>>[0]["task_evidence"]>["contract"]["premise_goals"]>[number],
  boundValue?: string
): readonly string[] {
  const tokensForValue = (value: string): readonly string[] => {
    const normalized = value.normalize("NFKC").toLowerCase().trim();
    if (/^[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+)+$/u.test(normalized)) return [normalized];
    const tokens = tokenizeBridgeText(value);
    return tokens.length === 0 && /^[\p{L}\p{N}]$/u.test(normalized) ? [normalized] : tokens;
  };
  const required = Object.values(goal.required_bindings ?? {}).flatMap(tokensForValue).filter((token) => token !== "caller");
  const bound = boundValue === undefined ? [] : tokensForValue(boundValue);
  if (boundValue !== undefined && required.length > 0) return [...new Set([...bound, ...required])].slice(0, 12);
  const focus = (goal.focus_tokens ?? []).flatMap(tokensForValue);
  return [...new Set([...bound, ...focus, ...required, ...tokenizeBridgeText(goal.predicate ?? "")])].slice(0, 12);
}

/** Extracts up to 8 initial bridge_recall queries deterministically from caller task_evidence before snapshot start. */
function extractInitialBridgeQueries(
  captured: Pick<Parameters<NonNullable<ConditionalFieldRecallPort["withPreparedExecution"]>>[0], "task_evidence" | "budget">
): string[] {
  const te = captured.task_evidence;
  if (te === undefined || te.mode === "produce_only" || (te.max_observation_steps ?? 0) <= 0) return [];
  if (captured.budget.work_units - captured.budget.finalization_reserve < 65_536 + 4_096) return [];
  if (captured.budget.memory_bytes < 393_216 + 65_536) return [];
  try {
    const queries: string[] = [];
    const seen = new Set<string>();
    const addQuery = (query: string) => {
      if (queries.length >= MAX_PREPREPARED_BRIDGE_QUERIES || query.trim().length === 0 || seen.has(query)) return;
      seen.add(query);
      queries.push(query);
    };
    const collectPlanQueries = (
      delivered_intervals: Parameters<typeof reduceTaskEvidence>[0]["delivered_intervals"],
      exposures: NonNullable<Parameters<typeof reduceTaskEvidence>[0]["exposures"]>
    ) => {
      const reduction = reduceTaskEvidence({
        contract: te.contract,
        observations: te.observations,
        ...(te.equality_edges === undefined ? {} : { equality_edges: te.equality_edges }),
        ...(te.difference_edges === undefined ? {} : { difference_edges: te.difference_edges }),
        ...(te.guard_constraints === undefined ? {} : { guard_constraints: te.guard_constraints }),
        ...(te.scope_certificate === undefined ? {} : { scope_certificate: te.scope_certificate }),
        delivered_intervals,
        exposures
      });
      const plan = planTaskObservations({
        contract: te.contract,
        reduction,
        observations: te.observations,
        exposures,
        ...(te.equality_edges === undefined ? {} : { equality_edges: te.equality_edges }),
        allow_open_scope_bridge: true
      });
      for (const gap of plan.gaps) {
        if (gap.legal_action.kind !== "bridge_recall") continue;
        addQuery(gap.legal_action.bridge_tokens.length > 0 ? gap.legal_action.bridge_tokens.join(" ") : gap.legal_action.query_hint);
        if (queries.length >= MAX_PREPREPARED_BRIDGE_QUERIES) break;
      }
    };
    collectPlanQueries([], []);
    if (queries.length < MAX_PREPREPARED_BRIDGE_QUERIES && te.observations.length > 0) {
      const syntheticIntervals = te.observations.map((obs) => ({
        workspace_id: obs.workspace_id,
        root_id: obs.mention_span.root_id,
        source_version: obs.mention_span.source_version,
        content_digest: obs.mention_span.content_digest,
        start_byte: obs.mention_span.abs_start,
        end_byte: obs.mention_span.abs_end
      }));
      const syntheticExposures = te.observations.flatMap((obs) => {
        const byteLen = Buffer.byteLength(obs.mention_span.text, "utf8");
        if (obs.mention_span.abs_end <= obs.mention_span.abs_start || byteLen !== obs.mention_span.abs_end - obs.mention_span.abs_start) {
          return [];
        }
        return [{
          workspace_id: obs.workspace_id,
          root_id: obs.mention_span.root_id,
          source_version: obs.mention_span.source_version,
          content_digest: obs.mention_span.content_digest,
          start_byte: obs.mention_span.abs_start,
          end_byte: obs.mention_span.abs_end,
          text: obs.mention_span.text
        }];
      });
      collectPlanQueries(syntheticIntervals, syntheticExposures);
    }
    const goals = te.contract.premise_goals ?? [];
    for (const goal of goals) {
      addQuery(goalBridgeTokens(goal).join(" "));
      for (const joinVar of goal.join_vars ?? []) {
        for (const obs of te.observations) {
          const boundVal = obs.bindings?.[joinVar];
          if (boundVal !== undefined && boundVal.trim().length > 0) {
            addQuery(goalBridgeTokens(goal, boundVal).join(" "));
          }
        }
      }
    }
    return queries;
  } catch {
    return [];
  }
}

