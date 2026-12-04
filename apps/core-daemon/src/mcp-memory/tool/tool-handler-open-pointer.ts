import {
  SoulOpenPointerResponseSchema,
  projectPassageOpenPointerResponse,
  type EvidenceTextDisclosures,
  type SoulOpenPointerRequest,
  type SoulOpenPointerPassageResponse,
  type SoulOpenPointerResponse,
  type SourceOpenTarget
} from "@do-soul/alaya-protocol";
import { openWorkspaceSourceTarget, projectEvidenceRead } from "@do-soul/alaya-core";
import { throwIfAborted } from "@do-soul/alaya-engine-gateway";
import type { RecallDeliveryLabelStore } from "../recall/recall-delivery-label-store.js";
import { attachOpenPointerIssuedSpans, buildPassageSpanIssuer, recallSessionScopeKey } from "../recall/recall-task-evidence-binding.js";
import { ToolNotFoundError, ToolUnavailableError } from "./tool-handler-support.js";
import type { McpMemoryToolCallContext, McpMemoryToolHandlerDependencies } from "./tool-handler-types.js";

export async function openPointer(
  deps: McpMemoryToolHandlerDependencies,
  request: SoulOpenPointerRequest,
  context: McpMemoryToolCallContext,
  now: () => string,
  generateId: () => string,
  interpretationClock?: string,
  deliveryLabelStore?: RecallDeliveryLabelStore
): Promise<SoulOpenPointerResponse | SoulOpenPointerPassageResponse> {
  if (request.delivery_id !== undefined && request.label !== undefined) {
    return await openLabelPointer(deps, request, context, generateId, deliveryLabelStore);
  }
  if (request.source_target !== undefined) {
    if (deps.fieldSource === undefined) {
      throw new ToolUnavailableError("Source target reader is not available.");
    }
    const evaluatedAsOf = interpretationClock ?? now();
    const sessionKey = recallSessionScopeKey(context);
    const opened = await openWorkspaceSourceTarget({
      reader: deps.fieldSource,
      workspaceId: context.workspaceId,
      sourceTarget: request.source_target,
      ...(request.start_offset === undefined ? {} : { startOffset: request.start_offset }),
      ...(request.byte_budget === undefined ? {} : { byteBudget: request.byte_budget }),
      ...(request.adjacent_turns === undefined ? {} : { adjacentTurns: request.adjacent_turns }),
      ...(request.adjacent_before === undefined ? {} : { adjacentBefore: request.adjacent_before }),
      ...(request.adjacent_after === undefined ? {} : { adjacentAfter: request.adjacent_after }),
      ...(request.adjacent_window === undefined ? {} : { adjacentWindow: request.adjacent_window }),
      ...(context.observePointerRead === undefined ? {} : { onRead: context.observePointerRead }),
      evaluatedAsOf
    });
    const projected = request.response_view === "passage"
      ? projectPassageOpenPointerResponse(opened, {
          address_mode: "source_target",
          as_of: evaluatedAsOf,
          ...(request.include_issued_spans === true ? { issueFragmentSpans: buildPassageSpanIssuer(context.workspaceId) } : {})
        })
      : request.include_issued_spans === true
        ? attachOpenPointerIssuedSpans(opened, context.workspaceId)
        : opened;
    throwIfAborted(context.abortSignal);
    if (opened.object_kind === "source_evidence") {
      const span = opened.content.span;
      if (span !== undefined && span.content_end > span.content_start) {
        deliveryLabelStore?.recordOpenedSlice({
          workspaceId: context.workspaceId, sessionKey, sourceTarget: request.source_target, asOf: evaluatedAsOf,
          deliveredSpan: { startByte: span.content_start, endByte: span.content_end }
        });
      }
      for (const adj of opened.adjacent_context ?? []) {
        if (adj.target.kind === "source_evidence" && adj.span.content_end > adj.span.content_start) {
          deliveryLabelStore?.recordOpenedSlice({
            workspaceId: context.workspaceId,
            sessionKey,
            sourceTarget: {
              root_kind: adj.target.root_kind, root_id: adj.target.root_id,
              source_version: adj.target.source_version, content_digest: adj.target.content_digest,
              ...(adj.target.evidence_object_id === null ? {} : { evidence_object_id: adj.target.evidence_object_id })
            },
            asOf: evaluatedAsOf,
            deliveredSpan: { startByte: adj.span.content_start, endByte: adj.span.content_end }
          });
        }
      }
    }
    return projected;
  }
  const objectId = request.object_id!;
  const memory = await deps.memoryService.findByIdScoped(objectId, context.workspaceId);
  if (memory !== null) {
    const full = memoryPointerResponse(memory);
    return request.response_view === "passage"
      ? projectPassageOpenPointerResponse(full, { address_mode: "object_id", as_of: now() })
      : full;
  }
  const evidence = await deps.evidenceService?.findByIdScoped?.(objectId, context.workspaceId);
  if (evidence !== undefined && evidence !== null) {
    const full = evidencePointerResponse(projectEvidenceRead(evidence, now()));
    return request.response_view === "passage"
      ? projectPassageOpenPointerResponse(full, { address_mode: "object_id", as_of: now() })
      : full;
  }
  throw new ToolNotFoundError(`Pointer object not found: ${objectId}`);
}

async function openLabelPointer(
  deps: McpMemoryToolHandlerDependencies,
  request: SoulOpenPointerRequest,
  context: McpMemoryToolCallContext,
  generateId: () => string,
  deliveryLabelStore?: RecallDeliveryLabelStore
): Promise<SoulOpenPointerResponse | SoulOpenPointerPassageResponse> {
  if (deps.fieldSource === undefined) {
    throw new ToolUnavailableError("Source target reader is not available.");
  }
  const sessionKey = recallSessionScopeKey(context);
  const deliveryId = request.delivery_id!;
  const label = request.label!;
  const resolved =
    deliveryLabelStore?.resolve(context.workspaceId, deliveryId, label, sessionKey) ??
    ({ status: "delivery_not_found" } as const);
  if (resolved.status === "delivery_not_found") {
    throw new ToolNotFoundError(`Recall delivery not found or expired: ${deliveryId}`);
  }
  if (resolved.status === "label_not_found") {
    throw new ToolNotFoundError(`Recall label not found in delivery ${deliveryId}: ${label}`);
  }
  const opened = await openWorkspaceSourceTarget({
    reader: deps.fieldSource,
    workspaceId: context.workspaceId,
    sourceTarget: resolved.sourceTarget,
    ...(request.start_offset === undefined ? {} : { startOffset: request.start_offset }),
    ...(request.byte_budget === undefined ? {} : { byteBudget: request.byte_budget }),
    ...(request.adjacent_turns === undefined ? {} : { adjacentTurns: request.adjacent_turns }),
    ...(request.adjacent_before === undefined ? {} : { adjacentBefore: request.adjacent_before }),
    ...(request.adjacent_after === undefined ? {} : { adjacentAfter: request.adjacent_after }),
    ...(request.adjacent_window === undefined ? {} : { adjacentWindow: request.adjacent_window }),
    ...(context.observePointerRead === undefined ? {} : { onRead: context.observePointerRead }),
    evaluatedAsOf: resolved.asOf
  });
  throwIfAborted(context.abortSignal);
  const adjacentPlan = planAdjacentPassageNeighbors({
    adjacentContext: opened.adjacent_context,
    workspaceId: context.workspaceId,
    sessionKey,
    parentDeliveryId: deliveryId,
    asOf: resolved.asOf,
    generateId,
    deliveryLabelStore
  });
  const addressed = request.response_view !== "passage" && request.adjacent_window === "byte_budget" && adjacentPlan.bindings !== undefined
    ? SoulOpenPointerResponseSchema.parse({ ...opened, adjacent_context: opened.adjacent_context?.map((turn, index) => ({
        ...turn, ...adjacentPlan.bindings?.[index]
      })) })
    : opened;
  const projected = request.response_view !== "passage"
    ? (request.include_issued_spans === true
        ? attachOpenPointerIssuedSpans(addressed, context.workspaceId)
        : addressed)
    : projectPassageOpenPointerResponse(opened, {
        address_mode: "label",
        delivery_id: deliveryId,
        label,
        as_of: resolved.asOf,
        ...(adjacentPlan.bindings === undefined ? {} : { adjacent_bindings: adjacentPlan.bindings }),
        ...(request.include_issued_spans === true ? { issueFragmentSpans: buildPassageSpanIssuer(context.workspaceId) } : {})
      });
  throwIfAborted(context.abortSignal);
  adjacentPlan.commit();
  if (opened.object_kind === "source_evidence" && opened.content.span !== undefined && opened.content.span.content_end > opened.content.span.content_start) {
    deliveryLabelStore?.recordOpenedSlice({
      workspaceId: context.workspaceId,
      sessionKey,
      deliveryId,
      label,
      sourceTarget: resolved.sourceTarget,
      asOf: resolved.asOf,
      deliveredSpan: { startByte: opened.content.span.content_start, endByte: opened.content.span.content_end }
    });
  }
  return projected;
}

function planAdjacentPassageNeighbors(input: Readonly<{
  readonly adjacentContext: SoulOpenPointerResponse["adjacent_context"];
  readonly workspaceId: string;
  readonly sessionKey: string;
  readonly parentDeliveryId: string;
  readonly asOf: string;
  readonly generateId: () => string;
  readonly deliveryLabelStore?: RecallDeliveryLabelStore;
}>): Readonly<{
  readonly bindings: readonly Readonly<{ readonly delivery_id: string; readonly label: string }>[] | undefined;
  readonly commit: () => void;
}> {
  const adjacent = input.adjacentContext;
  if (adjacent === undefined || adjacent.length === 0 || input.deliveryLabelStore === undefined) {
    return { bindings: undefined, commit: () => undefined };
  }
  const bindings: Array<{ readonly delivery_id: string; readonly label: string } | undefined> = [];
  const inFamilySlices: Array<{
    readonly deliveryId: string;
    readonly label: string;
    readonly sourceTarget: SourceOpenTarget;
    readonly deliveredSpan: Readonly<{ readonly startByte: number; readonly endByte: number }>;
  }> = [];
  const offPage: Array<{
    readonly idx: number;
    readonly label: string;
    readonly sourceTarget: SourceOpenTarget;
    readonly deliveredSpan?: Readonly<{ readonly startByte: number; readonly endByte: number }>;
  }> = [];
  let childSeq = 0;
  for (let idx = 0; idx < adjacent.length; idx += 1) {
    const adj = adjacent[idx]!;
    const target = adj.target;
    if (target.kind !== "source_evidence") continue;
    const sourceTarget: SourceOpenTarget = {
      root_kind: target.root_kind,
      root_id: target.root_id,
      source_version: target.source_version,
      content_digest: target.content_digest,
      ...(target.evidence_object_id === null ? {} : { evidence_object_id: target.evidence_object_id })
    };
    const deliveredSpan = adj.span.content_end > adj.span.content_start
      ? { startByte: adj.span.content_start, endByte: adj.span.content_end }
      : undefined;
    const existingBinding = input.deliveryLabelStore.findBindingInFamily(
      input.workspaceId,
      input.parentDeliveryId,
      sourceTarget
    );
    if (existingBinding !== undefined) {
      if (deliveredSpan !== undefined) {
        inFamilySlices.push({
          deliveryId: existingBinding.deliveryId,
          label: existingBinding.label,
          sourceTarget,
          deliveredSpan
        });
      }
      bindings[idx] = { delivery_id: existingBinding.deliveryId, label: existingBinding.label };
    } else {
      childSeq += 1;
      offPage.push({
        idx,
        label: `R${String(childSeq).padStart(2, "0")}`,
        sourceTarget,
        ...(deliveredSpan === undefined ? {} : { deliveredSpan })
      });
    }
  }
  let childId: string | undefined;
  if (offPage.length > 0) {
    childId = `delivery_${input.generateId()}`;
    for (const entry of offPage) {
      bindings[entry.idx] = { delivery_id: childId, label: entry.label };
    }
  }
  return {
    bindings: bindings.filter((b): b is { readonly delivery_id: string; readonly label: string } => b !== undefined),
    commit: () => {
      for (const item of inFamilySlices) {
        input.deliveryLabelStore!.recordOpenedSlice({
          workspaceId: input.workspaceId,
          sessionKey: input.sessionKey,
          deliveryId: item.deliveryId,
          label: item.label,
          sourceTarget: item.sourceTarget,
          asOf: input.asOf,
          deliveredSpan: item.deliveredSpan
        });
      }
      if (offPage.length > 0) {
        input.deliveryLabelStore!.recordChildDelivery({
          workspaceId: input.workspaceId,
          sessionKey: input.sessionKey,
          parentDeliveryId: input.parentDeliveryId,
          childDeliveryId: childId,
          entries: offPage.map((entry) => ({
            label: entry.label,
            sourceTarget: entry.sourceTarget,
            ...(entry.deliveredSpan === undefined ? {} : { deliveredSpan: entry.deliveredSpan })
          }))
        });
      }
    }
  };
}

function memoryPointerResponse(memory: Awaited<ReturnType<McpMemoryToolHandlerDependencies["memoryService"]["findByIdScoped"]>>) {
  if (memory === null) throw new ToolNotFoundError("Pointer object not found.");
  return SoulOpenPointerResponseSchema.parse({
    object_id: memory.object_id,
    object_kind: memory.object_kind,
    content: {
      object_id: memory.object_id,
      object_kind: memory.object_kind,
      schema_version: memory.schema_version,
      content: memory.content ?? null,
      domain_tags: memory.domain_tags ?? [],
      evidence_refs: memory.evidence_refs ?? []
    }
  });
}

function evidencePointerResponse(evidence: {
  readonly object_id: string;
  readonly object_kind: string;
  readonly schema_version: number;
  readonly gist: string | null;
  readonly excerpt: string | null;
  readonly text_disclosures: EvidenceTextDisclosures;
}) {
  return SoulOpenPointerResponseSchema.parse({
    object_id: evidence.object_id,
    object_kind: evidence.object_kind,
    content: {
      object_id: evidence.object_id,
      object_kind: evidence.object_kind,
      schema_version: evidence.schema_version,
      content: evidence.excerpt ?? evidence.gist ?? null,
      domain_tags: [],
      evidence_refs: [],
      gist: evidence.gist,
      excerpt: evidence.excerpt,
      text_disclosures: evidence.text_disclosures
    }
  });
}
