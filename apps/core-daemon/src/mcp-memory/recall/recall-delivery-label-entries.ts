import { AlayaError, stableCanonicalStringify, type Continuation, type SourceOpenTarget } from "@do-soul/alaya-protocol";
import type { DeliveredByteSpan } from "./recall-delivery-label-store.js";

export type StoredDeliveryEntry = Readonly<{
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

export function findTargetLabelInEntry(entry: StoredDeliveryEntry, targetKey: string): string | undefined {
  for (const [label, bound] of entry.targetsByLabel) {
    if (stableCanonicalStringify(bound) === targetKey) return label;
  }
  return undefined;
}

export function refreshRecency(entries: Map<string, StoredDeliveryEntry>, key: string, entry: StoredDeliveryEntry): void {
  entries.delete(key);
  entries.set(key, entry);
}

export function storeEntry(params: Readonly<{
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

export function deliveryKey(workspaceId: string, deliveryId: string): string {
  return JSON.stringify([workspaceId, deliveryId]);
}

export function normalizeSourceTarget(target: Readonly<{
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

export function sameDeliveryEntry(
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

export function bindLabel(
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
