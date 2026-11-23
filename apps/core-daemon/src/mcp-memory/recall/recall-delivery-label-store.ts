import {
  AlayaError,
  stableCanonicalStringify,
  type MemorySearchPageResultWire,
  type RecallMemberIndexLine,
  type SourceOpenTarget
} from "@do-soul/alaya-protocol";

const DEFAULT_MAX_DELIVERIES = 256;

export type RecallDeliveryLabelResolution =
  | Readonly<{ readonly status: "found"; readonly sourceTarget: SourceOpenTarget; readonly asOf: string }>
  | Readonly<{ readonly status: "delivery_not_found" }>
  | Readonly<{ readonly status: "label_not_found" }>;

export interface RecallDeliveryLabelStore {
  record(input: Readonly<{
    readonly workspaceId: string;
    readonly deliveryId: string;
    readonly asOf: string;
    readonly results: readonly MemorySearchPageResultWire[];
    readonly memberIndex?: readonly RecallMemberIndexLine[];
  }>): void;
  resolve(workspaceId: string, deliveryId: string, label: string): RecallDeliveryLabelResolution;
}

type StoredDeliveryEntry = Readonly<{
  readonly asOf: string;
  readonly targetsByLabel: ReadonlyMap<string, SourceOpenTarget>;
}>;

/** Per-handler bounded LRU mapping `(workspaceId, deliveryId, label)` to its bound SourceOpenTarget and clock. */
export function createRecallDeliveryLabelStore(
  options?: Readonly<{ readonly maxDeliveries?: number }>
): RecallDeliveryLabelStore {
  const maxDeliveries = options?.maxDeliveries ?? DEFAULT_MAX_DELIVERIES;
  if (!Number.isSafeInteger(maxDeliveries) || maxDeliveries < 1) {
    throw new AlayaError("VALIDATION", "maxDeliveries must be a positive safe integer");
  }
  const entries = new Map<string, StoredDeliveryEntry>();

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
      const existing = entries.get(key);
      if (existing !== undefined) {
        if (!sameDeliveryEntry(existing, input.asOf, targetsByLabel)) {
          throw new AlayaError(
            "CONFLICT",
            "Recall delivery label binding already exists with different targets or clock"
          );
        }
        // Idempotent replay: refresh LRU position without mutating original binding.
        entries.delete(key);
        entries.set(key, existing);
        return;
      }
      entries.set(key, { asOf: input.asOf, targetsByLabel });
      while (entries.size > maxDeliveries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) break;
        entries.delete(oldestKey);
      }
    },

    resolve(workspaceId, deliveryId, label) {
      const key = deliveryKey(workspaceId, deliveryId);
      const entry = entries.get(key);
      if (entry === undefined) return { status: "delivery_not_found" };
      // Refresh recency on read so actively navigated deliveries are retained.
      entries.delete(key);
      entries.set(key, entry);
      const sourceTarget = entry.targetsByLabel.get(label);
      if (sourceTarget === undefined) return { status: "label_not_found" };
      return { status: "found", sourceTarget, asOf: entry.asOf };
    }
  };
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
  asOf: string,
  nextLabels: ReadonlyMap<string, SourceOpenTarget>
): boolean {
  if (existing.asOf !== asOf || existing.targetsByLabel.size !== nextLabels.size) return false;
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
    throw new AlayaError(
      "CONFLICT",
      `Duplicate label ${label} in delivery ${deliveryId} maps to conflicting source targets`
    );
  }
  targetsByLabel.set(label, target);
}
