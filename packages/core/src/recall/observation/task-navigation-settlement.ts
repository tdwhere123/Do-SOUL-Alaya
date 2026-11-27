import {
  GapLegalActionSchema, canonicalJson, type GapLegalAction, type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import { computeActionKey } from "./task-gap-routing.js";

type LocalNavigation = Extract<GapLegalAction, { kind: "open_at" | "adjacent_turns" }>;

export function navigationSettlement(
  settled: ReadonlySet<string>, exposuresByPin: ReadonlyMap<string, readonly SourceExposureDescriptor[]>
): (action: GapLegalAction) => boolean {
  if (settled.size === 0) return () => false;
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
  return (action) => settled.has(computeActionKey(action)) ||
    ((action.kind === "open_at" || action.kind === "adjacent_turns") &&
      exposureSignatures(action, exposuresByPin).some(([delivery, signature]) =>
        [...(priorDeliveries.get(signature) ?? [])].some((prior) => prior !== delivery)));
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
