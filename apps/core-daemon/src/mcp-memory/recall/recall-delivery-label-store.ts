import {
  AlayaError,
  stableCanonicalStringify,
  type Continuation,
  type MemorySearchPageResultWire,
  type RecallMemberIndexLine,
  type SourceOpenTarget
} from "@do-soul/alaya-protocol";

const DEFAULT_MAX_DELIVERIES = 256;

export type RecallDeliveryLabelResolution =
  | Readonly<{ readonly status: "found"; readonly sourceTarget: SourceOpenTarget; readonly asOf: string }>
  | Readonly<{ readonly status: "delivery_not_found" }>
  | Readonly<{ readonly status: "label_not_found" }>;

export type RecallContinuationResolution =
  | Readonly<{ readonly status: "found"; readonly continuation: Continuation }>
  | Readonly<{ readonly status: "delivery_not_found" }>
  | Readonly<{ readonly status: "no_continuation" }>;

export type RecordedChildDelivery = Readonly<{
  readonly deliveryId: string;
  readonly asOf: string;
  readonly targetsByLabel: ReadonlyMap<string, SourceOpenTarget>;
}>;

export type FamilyTargetBinding = Readonly<{
  readonly deliveryId: string;
  readonly label: string;
}>;

export interface RecallDeliveryLabelStore {
  record(input: Readonly<{
    readonly workspaceId: string;
    readonly deliveryId: string;
    readonly asOf: string;
    readonly results: readonly MemorySearchPageResultWire[];
    readonly memberIndex?: readonly RecallMemberIndexLine[];
    readonly continuation?: Continuation | null;
  }>): void;
  recordChildDelivery(input: Readonly<{
    readonly workspaceId: string;
    readonly parentDeliveryId: string;
    readonly childDeliveryId?: string;
    readonly createChildDeliveryId?: () => string;
    readonly asOf?: string;
    readonly entries: readonly Readonly<{ readonly label: string; readonly sourceTarget: SourceOpenTarget }>[];
  }>): RecordedChildDelivery;
  findLabelForTarget(
    workspaceId: string,
    deliveryId: string,
    target: SourceOpenTarget
  ): string | undefined;
  findBindingInFamily(
    workspaceId: string,
    deliveryId: string,
    target: SourceOpenTarget
  ): FamilyTargetBinding | undefined;
  resolve(workspaceId: string, deliveryId: string, label: string): RecallDeliveryLabelResolution;
  resolveContinuation(workspaceId: string, deliveryIdOrAlias: string): RecallContinuationResolution;
}

type StoredDeliveryEntry = Readonly<{
  readonly workspaceId: string;
  readonly deliveryId: string;
  readonly alias?: string;
  readonly rootDeliveryId: string;
  readonly asOf: string;
  readonly targetsByLabel: ReadonlyMap<string, SourceOpenTarget>;
  readonly continuation: Continuation | null;
  readonly childDedupeKey?: string;
}>;

/** Per-handler bounded LRU mapping `(workspaceId, deliveryId | alias, label)` to its bound SourceOpenTarget, continuation, and clock. */
export function createRecallDeliveryLabelStore(
  options?: Readonly<{ readonly maxDeliveries?: number }>
): RecallDeliveryLabelStore {
  const maxDeliveries = options?.maxDeliveries ?? DEFAULT_MAX_DELIVERIES;
  if (!Number.isSafeInteger(maxDeliveries) || maxDeliveries < 1) {
    throw new AlayaError("VALIDATION", "maxDeliveries must be a positive safe integer");
  }
  const entries = new Map<string, StoredDeliveryEntry>();
  const deliveryIdByAlias = new Map<string, string>();
  const nextAliasOrdinalByWorkspace = new Map<string, number>();
  const childIdByDedupeKey = new Map<string, string>();
  const childIdsByRootKey = new Map<string, Set<string>>();

  const resolveEntry = (workspaceId: string, deliveryIdOrAlias: string): { key: string; entry: StoredDeliveryEntry } | undefined => {
    const directKey = deliveryKey(workspaceId, deliveryIdOrAlias);
    const direct = entries.get(directKey);
    if (direct !== undefined) return { key: directKey, entry: direct };
    const aliasedId = deliveryIdByAlias.get(directKey);
    if (aliasedId === undefined) return undefined;
    const aliasedKey = deliveryKey(workspaceId, aliasedId);
    const aliased = entries.get(aliasedKey);
    return aliased === undefined ? undefined : { key: aliasedKey, entry: aliased };
  };

  const allocateAlias = (workspaceId: string): string => {
    let ordinal = nextAliasOrdinalByWorkspace.get(workspaceId) ?? 1;
    let alias = `D${ordinal}`;
    while (entries.has(deliveryKey(workspaceId, alias)) || deliveryIdByAlias.has(deliveryKey(workspaceId, alias))) {
      ordinal += 1;
      alias = `D${ordinal}`;
    }
    nextAliasOrdinalByWorkspace.set(workspaceId, ordinal + 1);
    return alias;
  };

  return {
    record(input) {
      const targetsByLabel = new Map<string, SourceOpenTarget>();
      for (let offset = 0; offset < input.results.length; offset += 1) {
        const row = input.results[offset]!;
        if (row.target.kind !== "source_evidence") continue;
        const label = `R${String(offset + 1).padStart(2, "0")}`;
        bindLabel(targetsByLabel, label, normalizeSourceTarget(row.target), input.deliveryId);
      }
      for (const line of input.memberIndex ?? []) {
        if (line.source_target === undefined) continue;
        bindLabel(targetsByLabel, line.label, normalizeSourceTarget(line.source_target), input.deliveryId);
      }

      const key = deliveryKey(input.workspaceId, input.deliveryId);
      const continuation = input.continuation ?? null;
      const existing = entries.get(key);
      const alias = existing === undefined ? allocateAlias(input.workspaceId) : existing.alias;
      storeEntry({
        entries,
        deliveryIdByAlias,
        childIdByDedupeKey,
        childIdsByRootKey,
        maxDeliveries,
        workspaceId: input.workspaceId,
        key,
        deliveryId: input.deliveryId,
        ...(alias === undefined ? {} : { alias }),
        rootDeliveryId: input.deliveryId,
        asOf: input.asOf,
        targetsByLabel,
        continuation
      });
      if (existing === undefined && alias !== undefined) {
        deliveryIdByAlias.set(deliveryKey(input.workspaceId, alias), input.deliveryId);
      }
    },

    recordChildDelivery(input) {
      if (input.childDeliveryId !== undefined && input.childDeliveryId === input.parentDeliveryId) {
        throw new AlayaError("CONFLICT", "Child delivery id must differ from parent delivery id");
      }
      const resolvedParent = resolveEntry(input.workspaceId, input.parentDeliveryId);
      if (resolvedParent === undefined) {
        throw new AlayaError("NOT_FOUND", `Recall delivery not found or expired: ${input.parentDeliveryId}`);
      }
      const parentEntry = resolvedParent.entry;
      if (input.asOf !== undefined && input.asOf !== parentEntry.asOf) {
        throw new AlayaError("CONFLICT", "Child delivery clock must match parent delivery clock");
      }
      const effectiveAsOf = parentEntry.asOf;
      const rootDeliveryId = parentEntry.rootDeliveryId;
      const canonicalEntries = input.entries
        .map((item) => ({ label: item.label, sourceTarget: normalizeSourceTarget(item.sourceTarget) }))
        .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
      const targetsByLabel = new Map<string, SourceOpenTarget>();
      for (const item of canonicalEntries) {
        bindLabel(targetsByLabel, item.label, item.sourceTarget, input.childDeliveryId ?? parentEntry.deliveryId);
      }
      if (input.childDeliveryId !== undefined) {
        if (input.childDeliveryId.length === 0) {
          throw new AlayaError("VALIDATION", "Child delivery id must be non-empty");
        }
        if (input.childDeliveryId === rootDeliveryId) {
          throw new AlayaError("CONFLICT", "Child delivery id must differ from parent delivery id");
        }
        const explicitKey = deliveryKey(input.workspaceId, input.childDeliveryId);
        const existingById = entries.get(explicitKey);
        if (existingById !== undefined) {
          if (existingById.rootDeliveryId !== rootDeliveryId) {
            throw new AlayaError("CONFLICT", "Recall delivery label binding already exists under a different parent family");
          }
          if (!sameDeliveryEntry(existingById, rootDeliveryId, effectiveAsOf, targetsByLabel, null)) {
            throw new AlayaError("CONFLICT", "Recall delivery label binding already exists with different targets or clock");
          }
          refreshRecency(entries, explicitKey, existingById);
          return { deliveryId: input.childDeliveryId, asOf: existingById.asOf, targetsByLabel: existingById.targetsByLabel };
        }
      }
      const dedupeKey = stableCanonicalStringify({
        workspaceId: input.workspaceId,
        rootDeliveryId,
        entries: canonicalEntries
      });
      const existingChildId = childIdByDedupeKey.get(dedupeKey);
      if (existingChildId !== undefined) {
        const existingKey = deliveryKey(input.workspaceId, existingChildId);
        const existingEntry = entries.get(existingKey);
        if (existingEntry !== undefined && existingEntry.asOf === effectiveAsOf) {
          refreshRecency(entries, existingKey, existingEntry);
          return { deliveryId: existingChildId, asOf: existingEntry.asOf, targetsByLabel: existingEntry.targetsByLabel };
        }
        childIdByDedupeKey.delete(dedupeKey);
      }

      const childDeliveryId = input.childDeliveryId ?? input.createChildDeliveryId?.();
      if (childDeliveryId === undefined || childDeliveryId.length === 0) {
        throw new AlayaError("VALIDATION", "Child delivery id generator is required");
      }
      if (childDeliveryId === parentEntry.deliveryId || childDeliveryId === rootDeliveryId) {
        throw new AlayaError("CONFLICT", "Child delivery id must differ from parent delivery id");
      }
      const childKey = deliveryKey(input.workspaceId, childDeliveryId);
      storeEntry({
        entries,
        deliveryIdByAlias,
        childIdByDedupeKey,
        childIdsByRootKey,
        maxDeliveries,
        workspaceId: input.workspaceId,
        key: childKey,
        deliveryId: childDeliveryId,
        rootDeliveryId,
        asOf: effectiveAsOf,
        targetsByLabel,
        continuation: null,
        childDedupeKey: dedupeKey
      });
      childIdByDedupeKey.set(dedupeKey, childDeliveryId);
      const rootKey = deliveryKey(input.workspaceId, rootDeliveryId);
      let familyChildren = childIdsByRootKey.get(rootKey);
      if (familyChildren === undefined) {
        familyChildren = new Set<string>();
        childIdsByRootKey.set(rootKey, familyChildren);
      }
      familyChildren.add(childDeliveryId);
      return { deliveryId: childDeliveryId, asOf: effectiveAsOf, targetsByLabel };
    },

    findLabelForTarget(workspaceId, deliveryId, target) {
      const resolved = resolveEntry(workspaceId, deliveryId);
      if (resolved === undefined) return undefined;
      return findTargetLabelInEntry(resolved.entry, stableCanonicalStringify(normalizeSourceTarget(target)));
    },

    findBindingInFamily(workspaceId, deliveryId, target) {
      const resolvedCurrent = resolveEntry(workspaceId, deliveryId);
      if (resolvedCurrent === undefined) return undefined;
      const { key: currentKey, entry: currentEntry } = resolvedCurrent;
      const targetKey = stableCanonicalStringify(normalizeSourceTarget(target));
      const directLabel = findTargetLabelInEntry(currentEntry, targetKey);
      if (directLabel !== undefined) {
        refreshRecency(entries, currentKey, currentEntry);
        return { deliveryId: currentEntry.deliveryId, label: directLabel };
      }
      const rootId = currentEntry.rootDeliveryId;
      const rootKey = deliveryKey(workspaceId, rootId);
      if (rootId !== currentEntry.deliveryId) {
        const rootEntry = entries.get(rootKey);
        if (rootEntry !== undefined && rootEntry.asOf === currentEntry.asOf) {
          const rootLabel = findTargetLabelInEntry(rootEntry, targetKey);
          if (rootLabel !== undefined) {
            refreshRecency(entries, rootKey, rootEntry);
            return { deliveryId: rootId, label: rootLabel };
          }
        }
      }
      const familyChildren = childIdsByRootKey.get(rootKey);
      if (familyChildren !== undefined) {
        for (const childId of familyChildren) {
          if (childId === currentEntry.deliveryId) continue;
          const childKey = deliveryKey(workspaceId, childId);
          const childEntry = entries.get(childKey);
          if (childEntry === undefined || childEntry.asOf !== currentEntry.asOf) continue;
          const childLabel = findTargetLabelInEntry(childEntry, targetKey);
          if (childLabel !== undefined) {
            refreshRecency(entries, childKey, childEntry);
            return { deliveryId: childId, label: childLabel };
          }
        }
      }
      return undefined;
    },

    resolve(workspaceId, deliveryId, label) {
      const resolved = resolveEntry(workspaceId, deliveryId);
      if (resolved === undefined) return { status: "delivery_not_found" };
      // Refresh recency on read so actively navigated deliveries are retained.
      refreshRecency(entries, resolved.key, resolved.entry);
      const sourceTarget = resolved.entry.targetsByLabel.get(label);
      if (sourceTarget === undefined) return { status: "label_not_found" };
      return { status: "found", sourceTarget, asOf: resolved.entry.asOf };
    },

    resolveContinuation(workspaceId, deliveryIdOrAlias) {
      const resolved = resolveEntry(workspaceId, deliveryIdOrAlias);
      if (resolved === undefined) return { status: "delivery_not_found" };
      refreshRecency(entries, resolved.key, resolved.entry);
      if (resolved.entry.continuation === null) return { status: "no_continuation" };
      return { status: "found", continuation: resolved.entry.continuation };
    }
  };
}

function findTargetLabelInEntry(entry: StoredDeliveryEntry, targetKey: string): string | undefined {
  for (const [label, bound] of entry.targetsByLabel) {
    if (stableCanonicalStringify(bound) === targetKey) return label;
  }
  return undefined;
}

function refreshRecency(entries: Map<string, StoredDeliveryEntry>, key: string, entry: StoredDeliveryEntry): void {
  entries.delete(key);
  entries.set(key, entry);
}

function storeEntry(params: Readonly<{
  readonly entries: Map<string, StoredDeliveryEntry>;
  readonly deliveryIdByAlias: Map<string, string>;
  readonly childIdByDedupeKey: Map<string, string>;
  readonly childIdsByRootKey: Map<string, Set<string>>;
  readonly maxDeliveries: number;
  readonly workspaceId: string;
  readonly key: string;
  readonly deliveryId: string;
  readonly alias?: string;
  readonly rootDeliveryId: string;
  readonly asOf: string;
  readonly targetsByLabel: ReadonlyMap<string, SourceOpenTarget>;
  readonly continuation: Continuation | null;
  readonly childDedupeKey?: string;
}>): void {
  const { entries, deliveryIdByAlias, childIdByDedupeKey, childIdsByRootKey, maxDeliveries, key } = params;
  const existing = entries.get(key);
  if (existing !== undefined) {
    if (existing.rootDeliveryId !== params.rootDeliveryId) {
      throw new AlayaError("CONFLICT", "Recall delivery label binding already exists under a different parent family");
    }
    if (!sameDeliveryEntry(existing, params.rootDeliveryId, params.asOf, params.targetsByLabel, params.continuation)) {
      throw new AlayaError("CONFLICT", "Recall delivery label binding already exists with different targets or clock");
    }
    // Idempotent replay: refresh LRU position without mutating original binding.
    refreshRecency(entries, key, existing);
    return;
  }
  entries.set(key, {
    workspaceId: params.workspaceId,
    deliveryId: params.deliveryId,
    ...(params.alias === undefined ? {} : { alias: params.alias }),
    rootDeliveryId: params.rootDeliveryId,
    asOf: params.asOf,
    targetsByLabel: params.targetsByLabel,
    continuation: params.continuation,
    ...(params.childDedupeKey === undefined ? {} : { childDedupeKey: params.childDedupeKey })
  });
  while (entries.size > maxDeliveries) {
    const oldest = entries.entries().next().value;
    if (oldest === undefined) break;
    const [oldestKey, oldestEntry] = oldest;
    entries.delete(oldestKey);
    if (oldestEntry.alias !== undefined) {
      deliveryIdByAlias.delete(deliveryKey(oldestEntry.workspaceId, oldestEntry.alias));
    }
    if (oldestEntry.childDedupeKey !== undefined) {
      childIdByDedupeKey.delete(oldestEntry.childDedupeKey);
    }
    const oldestRootKey = deliveryKey(oldestEntry.workspaceId, oldestEntry.rootDeliveryId);
    const family = childIdsByRootKey.get(oldestRootKey);
    if (family !== undefined) {
      family.delete(oldestEntry.deliveryId);
      if (family.size === 0) childIdsByRootKey.delete(oldestRootKey);
    }
  }
}

function deliveryKey(workspaceId: string, deliveryId: string): string {
  return JSON.stringify([workspaceId, deliveryId]);
}

function normalizeSourceTarget(target: Readonly<{
  readonly root_kind: SourceOpenTarget["root_kind"];
  readonly root_id: string;
  readonly source_version: string;
  readonly content_digest: string;
  readonly evidence_object_id?: string | null;
}>): SourceOpenTarget {
  return {
    root_kind: target.root_kind,
    root_id: target.root_id,
    source_version: target.source_version,
    content_digest: target.content_digest,
    ...(target.evidence_object_id == null ? {} : { evidence_object_id: target.evidence_object_id })
  };
}

function sameDeliveryEntry(
  existing: StoredDeliveryEntry,
  rootDeliveryId: string,
  asOf: string,
  nextLabels: ReadonlyMap<string, SourceOpenTarget>,
  continuation: Continuation | null
): boolean {
  if (
    existing.rootDeliveryId !== rootDeliveryId ||
    existing.asOf !== asOf ||
    existing.targetsByLabel.size !== nextLabels.size ||
    stableCanonicalStringify(existing.continuation) !== stableCanonicalStringify(continuation)
  ) {
    return false;
  }
  for (const [label, target] of nextLabels) {
    const prior = existing.targetsByLabel.get(label);
    if (prior === undefined || stableCanonicalStringify(prior) !== stableCanonicalStringify(target)) {
      return false;
    }
  }
  return true;
}

function bindLabel(
  targetsByLabel: Map<string, SourceOpenTarget>,
  label: string,
  target: SourceOpenTarget,
  deliveryId: string
): void {
  const existing = targetsByLabel.get(label);
  if (existing !== undefined) {
    if (stableCanonicalStringify(existing) === stableCanonicalStringify(target)) return;
    throw new AlayaError("CONFLICT", `Duplicate label ${label} in delivery ${deliveryId} maps to conflicting source targets`);
  }
  targetsByLabel.set(label, target);
}
