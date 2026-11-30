import { computeExposureSlicePin } from "@do-soul/alaya-core";
import {
  AlayaError,
  stableCanonicalStringify,
  type Continuation,
  type MemorySearchPageResultWire,
  type PassageItem,
  type RecallMemberIndexLine,
  type SourceOpenTarget
} from "@do-soul/alaya-protocol";

const DEFAULT_MAX_DELIVERIES = 256;

export type DeliveredByteSpan = Readonly<{ readonly startByte: number; readonly endByte: number }>;

export type RecallDeliveryLabelResolution =
  | Readonly<{
      readonly status: "found";
      readonly sourceTarget: SourceOpenTarget;
      readonly asOf: string;
      readonly deliveredSpan?: DeliveredByteSpan;
      readonly deliveredSlices: readonly DeliveredByteSpan[];
    }>
  | Readonly<{ readonly status: "delivery_not_found" }>
  | Readonly<{ readonly status: "label_not_found" }>;

export type RecallTargetSlicesResolution = Readonly<{
  readonly asOf: string;
  readonly deliveredSlices: readonly DeliveredByteSpan[];
}>;

export type RecallPinnedSliceResolution = Readonly<{
  readonly sourceTarget: SourceOpenTarget;
  readonly asOf: string;
  readonly deliveredSpan: DeliveredByteSpan;
  readonly deliverySlot?: Readonly<{ readonly delivery_id: string; readonly label: string }>;
}>;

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
    readonly sessionKey?: string;
    readonly deliveryId: string;
    readonly asOf: string;
    readonly results: readonly MemorySearchPageResultWire[];
    readonly passageItems?: readonly PassageItem[];
    readonly memberIndex?: readonly RecallMemberIndexLine[];
    readonly continuation?: Continuation | null;
  }>): void;
  recordOpenedSlice(input: Readonly<{
    readonly workspaceId: string;
    readonly sessionKey?: string;
    readonly deliveryId?: string;
    readonly label?: string;
    readonly sourceTarget: SourceOpenTarget;
    readonly asOf: string;
    readonly deliveredSpan: DeliveredByteSpan;
  }>): void;
  recordChildDelivery(input: Readonly<{
    readonly workspaceId: string;
    readonly sessionKey?: string;
    readonly parentDeliveryId: string;
    readonly childDeliveryId?: string;
    readonly createChildDeliveryId?: () => string;
    readonly asOf?: string;
    readonly entries: readonly Readonly<{ readonly label: string; readonly sourceTarget: SourceOpenTarget; readonly deliveredSpan?: DeliveredByteSpan }>[];
  }>): RecordedChildDelivery;
  findLabelForTarget(workspaceId: string, deliveryId: string, target: SourceOpenTarget): string | undefined;
  findBindingInFamily(workspaceId: string, deliveryId: string, target: SourceOpenTarget): FamilyTargetBinding | undefined;
  resolve(workspaceId: string, deliveryId: string, label: string, sessionKey?: string): RecallDeliveryLabelResolution;
  resolveTargetSlices(workspaceId: string, target: SourceOpenTarget, sessionKey?: string): RecallTargetSlicesResolution | undefined;
  resolveSliceByPin(workspaceId: string, pin16: string, sessionKey?: string): RecallPinnedSliceResolution | undefined;
  resolveContinuation(workspaceId: string, deliveryIdOrAlias: string, sessionKey?: string): RecallContinuationResolution;
}

type StoredDeliveryEntry = Readonly<{
  readonly workspaceId: string;
  readonly sessionKey?: string;
  readonly deliveryId: string;
  readonly alias?: string;
  readonly rootDeliveryId: string;
  readonly asOf: string;
  readonly targetsByLabel: ReadonlyMap<string, SourceOpenTarget>;
  readonly slicesByLabel: Map<string, DeliveredByteSpan[]>;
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
  const slicesByTargetKey = new Map<string, { sessionKey?: string; asOf: string; slices: DeliveredByteSpan[] }>();
  const slicesByPinKey = new Map<string, { sessionKey?: string; sourceTarget: SourceOpenTarget; asOf: string; deliveredSpan: DeliveredByteSpan; deliverySlot?: { delivery_id: string; label: string } }>();

  const targetSliceMapKey = (workspaceId: string, sessionKey: string | undefined, target: SourceOpenTarget): string =>
    stableCanonicalStringify([workspaceId, sessionKey ?? null, normalizeSourceTarget(target)]);

  const pinSliceMapKey = (workspaceId: string, sessionKey: string | undefined, pin16: string): string =>
    stableCanonicalStringify([workspaceId, sessionKey ?? null, pin16]);

  const sessionMatches = (entrySessionKey: string | undefined, querySessionKey: string | undefined): boolean =>
    entrySessionKey === undefined || querySessionKey === entrySessionKey;

  const appendUniqueSlice = (list: DeliveredByteSpan[], span: DeliveredByteSpan): void => {
    if (span.endByte <= span.startByte) return;
    if (!list.some((s) => s.startByte === span.startByte && s.endByte === span.endByte)) list.push(span);
  };

  const recordTargetAndPinSlice = (
    workspaceId: string, sessionKey: string | undefined, target: SourceOpenTarget,
    asOf: string, span: DeliveredByteSpan, deliverySlot?: { delivery_id: string; label: string }
  ): void => {
    if (span.endByte <= span.startByte) return;
    const tKey = targetSliceMapKey(workspaceId, sessionKey, target);
    const existing = slicesByTargetKey.get(tKey);
    if (existing !== undefined) {
      slicesByTargetKey.delete(tKey);
      appendUniqueSlice(existing.slices, span);
      slicesByTargetKey.set(tKey, { ...(sessionKey === undefined ? {} : { sessionKey }), asOf, slices: existing.slices });
    } else {
      slicesByTargetKey.set(tKey, { ...(sessionKey === undefined ? {} : { sessionKey }), asOf, slices: [span] });
      while (slicesByTargetKey.size > maxDeliveries * 8) {
        const oldest = slicesByTargetKey.keys().next().value;
        if (oldest === undefined) break;
        slicesByTargetKey.delete(oldest);
      }
    }
    const pin16 = computeExposureSlicePin({
      workspace_id: workspaceId, root_id: target.root_id, source_version: target.source_version,
      content_digest: target.content_digest, start_byte: span.startByte, end_byte: span.endByte
    });
    const pKey = pinSliceMapKey(workspaceId, sessionKey, pin16);
    slicesByPinKey.delete(pKey);
    slicesByPinKey.set(pKey, {
      ...(sessionKey === undefined ? {} : { sessionKey }),
      sourceTarget: target, asOf, deliveredSpan: span,
      ...(deliverySlot === undefined ? {} : { deliverySlot })
    });
    while (slicesByPinKey.size > maxDeliveries * 16) {
      const oldest = slicesByPinKey.keys().next().value;
      if (oldest === undefined) break;
      slicesByPinKey.delete(oldest);
    }
  };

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
      const slicesByLabel = new Map<string, DeliveredByteSpan[]>();
      const addLabelSlice = (label: string, target: SourceOpenTarget, span: DeliveredByteSpan): void => {
        if (span.endByte <= span.startByte) return;
        const list = slicesByLabel.get(label) ?? [];
        appendUniqueSlice(list, span);
        slicesByLabel.set(label, list);
        recordTargetAndPinSlice(input.workspaceId, input.sessionKey, target, input.asOf, span, { delivery_id: input.deliveryId, label });
      };
      for (let offset = 0; offset < input.results.length; offset += 1) {
        const row = input.results[offset]!;
        if (row.target.kind !== "source_evidence") continue;
        const label = `R${String(offset + 1).padStart(2, "0")}`;
        const normalizedTarget = normalizeSourceTarget(row.target);
        bindLabel(targetsByLabel, label, normalizedTarget, input.deliveryId);
        if (row.payload_available === true && row.target.span !== undefined && row.target.span.content_end > row.target.span.content_start) {
          addLabelSlice(label, normalizedTarget, { startByte: row.target.span.content_start, endByte: row.target.span.content_end });
        }
      }
      for (const pItem of input.passageItems ?? []) {
        if (pItem.kind !== "source_passage" || pItem.label === undefined) continue;
        const target = targetsByLabel.get(pItem.label);
        if (target === undefined) continue;
        for (const frag of pItem.fragments) {
          addLabelSlice(pItem.label, target, { startByte: frag.start_byte, endByte: frag.end_byte });
        }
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
        entries, deliveryIdByAlias, childIdByDedupeKey, childIdsByRootKey, maxDeliveries,
        workspaceId: input.workspaceId, ...(input.sessionKey === undefined ? {} : { sessionKey: input.sessionKey }),
        key, deliveryId: input.deliveryId, ...(alias === undefined ? {} : { alias }), rootDeliveryId: input.deliveryId,
        asOf: input.asOf, targetsByLabel, slicesByLabel, continuation
      });
      if (existing === undefined && alias !== undefined) {
        deliveryIdByAlias.set(deliveryKey(input.workspaceId, alias), input.deliveryId);
      }
    },

    recordOpenedSlice(input) {
      if (input.deliveredSpan.endByte <= input.deliveredSpan.startByte) return;
      const normalizedTarget = normalizeSourceTarget(input.sourceTarget);
      let effectiveSessionKey = input.sessionKey;
      let deliverySlot: { delivery_id: string; label: string } | undefined;
      if (input.deliveryId !== undefined && input.label !== undefined) {
        const resolved = resolveEntry(input.workspaceId, input.deliveryId);
        if (resolved !== undefined && sessionMatches(resolved.entry.sessionKey, input.sessionKey)) {
          effectiveSessionKey ??= resolved.entry.sessionKey;
          const bound = resolved.entry.targetsByLabel.get(input.label);
          if (bound !== undefined && stableCanonicalStringify(bound) === stableCanonicalStringify(normalizedTarget)) {
            const list = resolved.entry.slicesByLabel.get(input.label) ?? [];
            appendUniqueSlice(list, input.deliveredSpan);
            resolved.entry.slicesByLabel.set(input.label, list);
            refreshRecency(entries, resolved.key, resolved.entry);
            deliverySlot = { delivery_id: resolved.entry.deliveryId, label: input.label };
          }
        }
      }
      recordTargetAndPinSlice(input.workspaceId, effectiveSessionKey, normalizedTarget, input.asOf, input.deliveredSpan, deliverySlot);
    },

    recordChildDelivery(input) {
      if (input.childDeliveryId !== undefined && input.childDeliveryId === input.parentDeliveryId) {
        throw new AlayaError("CONFLICT", "Child delivery id must differ from parent delivery id");
      }
      const resolvedParent = resolveEntry(input.workspaceId, input.parentDeliveryId);
      if (resolvedParent === undefined || !sessionMatches(resolvedParent.entry.sessionKey, input.sessionKey)) {
        throw new AlayaError("NOT_FOUND", `Recall delivery not found or expired: ${input.parentDeliveryId}`);
      }
      const parentEntry = resolvedParent.entry;
      const effectiveSessionKey = input.sessionKey ?? parentEntry.sessionKey;
      if (input.asOf !== undefined && input.asOf !== parentEntry.asOf) {
        throw new AlayaError("CONFLICT", "Child delivery clock must match parent delivery clock");
      }
      const effectiveAsOf = parentEntry.asOf;
      const rootDeliveryId = parentEntry.rootDeliveryId;
      const canonicalEntries = input.entries
        .map((item) => ({
          label: item.label,
          sourceTarget: normalizeSourceTarget(item.sourceTarget),
          ...(item.deliveredSpan === undefined ? {} : { deliveredSpan: item.deliveredSpan })
        }))
        .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
      const targetsByLabel = new Map<string, SourceOpenTarget>();
      const slicesByLabel = new Map<string, DeliveredByteSpan[]>();
      for (const item of canonicalEntries) {
        bindLabel(targetsByLabel, item.label, item.sourceTarget, input.childDeliveryId ?? parentEntry.deliveryId);
        if (item.deliveredSpan !== undefined && item.deliveredSpan.endByte > item.deliveredSpan.startByte) {
          slicesByLabel.set(item.label, [item.deliveredSpan]);
        }
      }
      const registerChildSlicesWithId = (cid: string): void => {
        for (const item of canonicalEntries) {
          if (item.deliveredSpan !== undefined && item.deliveredSpan.endByte > item.deliveredSpan.startByte) {
            recordTargetAndPinSlice(input.workspaceId, effectiveSessionKey, item.sourceTarget, effectiveAsOf, item.deliveredSpan, { delivery_id: cid, label: item.label });
          }
        }
      };
      if (input.childDeliveryId !== undefined) {
        if (input.childDeliveryId.length === 0) throw new AlayaError("VALIDATION", "Child delivery id must be non-empty");
        if (input.childDeliveryId === rootDeliveryId) throw new AlayaError("CONFLICT", "Child delivery id must differ from parent delivery id");
        const explicitKey = deliveryKey(input.workspaceId, input.childDeliveryId);
        const existingById = entries.get(explicitKey);
        if (existingById !== undefined) {
          if (existingById.rootDeliveryId !== rootDeliveryId) throw new AlayaError("CONFLICT", "Recall delivery label binding already exists under a different parent family");
          if (!sameDeliveryEntry(existingById, rootDeliveryId, effectiveAsOf, targetsByLabel, null)) throw new AlayaError("CONFLICT", "Recall delivery label binding already exists with different targets or clock");
          for (const [lbl, list] of slicesByLabel) {
            const cur = existingById.slicesByLabel.get(lbl) ?? [];
            for (const sp of list) appendUniqueSlice(cur, sp);
            existingById.slicesByLabel.set(lbl, cur);
          }
          registerChildSlicesWithId(input.childDeliveryId);
          refreshRecency(entries, explicitKey, existingById);
          return { deliveryId: input.childDeliveryId, asOf: existingById.asOf, targetsByLabel: existingById.targetsByLabel };
        }
      }
      const dedupeKey = stableCanonicalStringify({
        workspaceId: input.workspaceId, sessionKey: effectiveSessionKey ?? null, rootDeliveryId,
        entries: canonicalEntries.map(({ label, sourceTarget }) => ({ label, sourceTarget }))
      });
      const existingChildId = childIdByDedupeKey.get(dedupeKey);
      if (existingChildId !== undefined) {
        const existingKey = deliveryKey(input.workspaceId, existingChildId);
        const existingEntry = entries.get(existingKey);
        if (existingEntry !== undefined && existingEntry.asOf === effectiveAsOf) {
          for (const [lbl, list] of slicesByLabel) {
            const cur = existingEntry.slicesByLabel.get(lbl) ?? [];
            for (const sp of list) appendUniqueSlice(cur, sp);
            existingEntry.slicesByLabel.set(lbl, cur);
          }
          registerChildSlicesWithId(existingChildId);
          refreshRecency(entries, existingKey, existingEntry);
          return { deliveryId: existingChildId, asOf: existingEntry.asOf, targetsByLabel: existingEntry.targetsByLabel };
        }
        childIdByDedupeKey.delete(dedupeKey);
      }

      const childDeliveryId = input.childDeliveryId ?? input.createChildDeliveryId?.();
      if (childDeliveryId === undefined || childDeliveryId.length === 0) throw new AlayaError("VALIDATION", "Child delivery id generator is required");
      if (childDeliveryId === parentEntry.deliveryId || childDeliveryId === rootDeliveryId) throw new AlayaError("CONFLICT", "Child delivery id must differ from parent delivery id");
      const childKey = deliveryKey(input.workspaceId, childDeliveryId);
      storeEntry({
        entries, deliveryIdByAlias, childIdByDedupeKey, childIdsByRootKey, maxDeliveries,
        workspaceId: input.workspaceId, ...(effectiveSessionKey === undefined ? {} : { sessionKey: effectiveSessionKey }),
        key: childKey, deliveryId: childDeliveryId,
        rootDeliveryId, asOf: effectiveAsOf, targetsByLabel, slicesByLabel,
        continuation: null, childDedupeKey: dedupeKey
      });
      registerChildSlicesWithId(childDeliveryId);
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

    resolve(workspaceId, deliveryId, label, sessionKey) {
      const resolved = resolveEntry(workspaceId, deliveryId);
      if (resolved === undefined || !sessionMatches(resolved.entry.sessionKey, sessionKey)) return { status: "delivery_not_found" };
      refreshRecency(entries, resolved.key, resolved.entry);
      const sourceTarget = resolved.entry.targetsByLabel.get(label);
      if (sourceTarget === undefined) return { status: "label_not_found" };
      const slices = resolved.entry.slicesByLabel.get(label) ?? [];
      const deliveredSpan = slices[0];
      return {
        status: "found",
        sourceTarget,
        asOf: resolved.entry.asOf,
        ...(deliveredSpan === undefined ? {} : { deliveredSpan }),
        deliveredSlices: [...slices]
      };
    },

    resolveTargetSlices(workspaceId, target, sessionKey) {
      const found = slicesByTargetKey.get(targetSliceMapKey(workspaceId, sessionKey, target))
        ?? (sessionKey !== undefined ? slicesByTargetKey.get(targetSliceMapKey(workspaceId, undefined, target)) : undefined);
      return found === undefined ? undefined : { asOf: found.asOf, deliveredSlices: [...found.slices] };
    },

    resolveSliceByPin(workspaceId, pin16, sessionKey) {
      const found = slicesByPinKey.get(pinSliceMapKey(workspaceId, sessionKey, pin16))
        ?? (sessionKey !== undefined ? slicesByPinKey.get(pinSliceMapKey(workspaceId, undefined, pin16)) : undefined);
      if (found === undefined) return undefined;
      return {
        sourceTarget: found.sourceTarget,
        asOf: found.asOf,
        deliveredSpan: found.deliveredSpan,
        ...(found.deliverySlot === undefined ? {} : { deliverySlot: found.deliverySlot })
      };
    },

    resolveContinuation(workspaceId, deliveryIdOrAlias, sessionKey) {
      const resolved = resolveEntry(workspaceId, deliveryIdOrAlias);
      if (resolved === undefined || !sessionMatches(resolved.entry.sessionKey, sessionKey)) return { status: "delivery_not_found" };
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
  readonly sessionKey?: string;
  readonly key: string;
  readonly deliveryId: string;
  readonly alias?: string;
  readonly rootDeliveryId: string;
  readonly asOf: string;
  readonly targetsByLabel: ReadonlyMap<string, SourceOpenTarget>;
  readonly slicesByLabel: Map<string, DeliveredByteSpan[]>;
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
    for (const [lbl, list] of params.slicesByLabel) {
      const cur = existing.slicesByLabel.get(lbl) ?? [];
      for (const sp of list) {
        if (!cur.some((s) => s.startByte === sp.startByte && s.endByte === sp.endByte)) cur.push(sp);
      }
      existing.slicesByLabel.set(lbl, cur);
    }
    refreshRecency(entries, key, existing);
    return;
  }
  entries.set(key, {
    workspaceId: params.workspaceId,
    ...(params.sessionKey === undefined ? {} : { sessionKey: params.sessionKey }),
    deliveryId: params.deliveryId,
    ...(params.alias === undefined ? {} : { alias: params.alias }),
    rootDeliveryId: params.rootDeliveryId,
    asOf: params.asOf,
    targetsByLabel: params.targetsByLabel,
    slicesByLabel: params.slicesByLabel,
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
