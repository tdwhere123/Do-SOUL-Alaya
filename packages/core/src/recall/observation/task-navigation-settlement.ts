import {
  GapLegalActionSchema, canonicalJson, type GapLegalAction, type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import {
  computeActionKey, directoryActionKey, directoryEntrySignature, isDirectoryQuoteAlreadyExposed,
  resolveDirectorySlotIdentity, type DirectoryClueLike
} from "./task-gap-routing.js";

type LocalNavigation = Extract<GapLegalAction, { kind: "open_at" | "adjacent_turns" }>;

export function navigationSettlement(
  settled: ReadonlySet<string>, exposuresByPin: ReadonlyMap<string, readonly SourceExposureDescriptor[]>,
  directoryEntries: readonly DirectoryClueLike[] = []
): (action: GapLegalAction) => boolean {
  const priorDeliveries = new Map<string, Set<string>>();
  for (const key of settled) {
    const action = parseSettledNavigation(key);
    if (action === null) continue;
    for (const [delivery, signature] of exposureSignatures(action, exposuresByPin)) {
      const seen = priorDeliveries.get(signature) ?? new Set<string>();
      seen.add(delivery);
      priorDeliveries.set(signature, seen);
    }
  }
  const directorySignatures = new Map<string, string>(), settledDirectorySignatures = new Set<string>();
  const exposedDirectoryKeys = new Set<string>();
  if (directoryEntries.length > 0) {
    const workspaces = [...new Set([...exposuresByPin.values()].map((entries) => entries[0]?.workspace_id)
      .filter((workspace) => workspace !== undefined))];
    for (const entry of directoryEntries) {
      const slot = resolveDirectorySlotIdentity(entry, workspaces);
      if ("reason" in slot) continue;
      const key = directoryActionKey({ kind: "delivery_slot", ...slot, label: entry.label });
      if (isDirectoryQuoteAlreadyExposed(entry, slot.workspace_id, exposuresByPin)) exposedDirectoryKeys.add(key);
      const signature = directoryEntrySignature(entry, slot.workspace_id);
      if (signature === undefined) continue;
      directorySignatures.set(key, signature);
      if (settled.has(key)) settledDirectorySignatures.add(signature);
    }
  }
  return (action) => {
    const key = computeActionKey(action);
    if (settled.has(key)) return true;
    if (action.kind === "open_directory_entry" && action.target.kind === "delivery_slot") {
      const signature = directorySignatures.get(key);
      return exposedDirectoryKeys.has(key) || (signature !== undefined && settledDirectorySignatures.has(signature));
    }
    return priorDeliveries.size > 0 && (action.kind === "open_at" || action.kind === "adjacent_turns") &&
      exposureSignatures(action, exposuresByPin).some(([delivery, signature]) =>
        [...(priorDeliveries.get(signature) ?? [])].some((prior) => prior !== delivery));
  };
}

function parseSettledNavigation(key: string): LocalNavigation | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(key);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 4) return null;
  const [kind, root_id, coordinate, target] = parsed;
  if (kind !== "open_at" && kind !== "adjacent_turns") return null;
  const action = GapLegalActionSchema.safeParse({ kind, root_id, target,
    ...(kind === "open_at" ? { byte_offset: coordinate } : { adjacent_turns: coordinate }) });
  if (!action.success || (action.data.kind !== "open_at" && action.data.kind !== "adjacent_turns")) return null;
  return action.data;
}

function exposureSignatures(
  action: LocalNavigation, exposuresByPin: ReadonlyMap<string, readonly SourceExposureDescriptor[]>
): readonly (readonly [string, string])[] {
  const { target } = action;
  if (target.kind !== "pinned_source" || target.delivery_id === undefined) return [];
  const coordinate = action.kind === "open_at" ? action.byte_offset : action.adjacent_turns;
  const pin = canonicalJson([target.workspace_id, target.root_id, target.source_version, target.content_digest]);
  const exposures = exposuresByPin.get(pin) ?? [];
  return exposures.flatMap((exp) => {
    if (exp.delivery_slot === undefined || exp.delivery_slot.delivery_id !== target.delivery_id || exp.delivery_slot.label !== target.label) return [];
    const text = exp.text.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
    return [[target.delivery_id!, canonicalJson([target.workspace_id, action.kind, coordinate, exp.start_byte, exp.end_byte, text])] as const];
  });
}
