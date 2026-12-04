import { MAX_BYTE_BUDGET_ADJACENT_TURNS, type GapLegalAction, type PhysicalByteInterval } from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { mergeVersionedPhysicalIntervals, uncoveredPhysicalBytes, versionedPinKey, type MergedVersionedIntervalMap } from "./physical-interval-coverage.js";
import { computeActionKey, type DirectoryClueLike } from "./task-gap-routing.js";

export interface ActionCostQuote {
  /** Planning estimate used only to compare affordances. */
  readonly ranking_estimate: number;
  /** Minimum executable work prefix, exclusive of the session's finalization reserve. */
  readonly enforceable_execution_prefix: number;
  readonly incremental_logical_bytes: number;
  readonly estimated_native_io_bytes: number;
  readonly work_units_estimate: number;
  readonly repack_verify_deliver_estimate: number;
}

export type ActionCostQuoteOverride = Partial<ActionCostQuote>;
export type ActionCostQuoteProvider = ReadonlyMap<string, ActionCostQuoteOverride> |
  ((action: GapLegalAction, actionKey: string) => ActionCostQuoteOverride | undefined);

export const OBSERVATION_READ_PAGE_BYTES = 16_384;

export function quoteObservationAction(action: GapLegalAction, context: Readonly<{
  coverage?: MergedVersionedIntervalMap;
  directoryEntries?: readonly DirectoryClueLike[];
  readInterval?: PhysicalByteInterval;
  rankingScale?: number;
  overrides?: ActionCostQuoteProvider;
}> = {}): ActionCostQuote {
  const windowBytes = action.kind === "adjacent_turns" && action.adjacent_window === "byte_budget"
    ? Math.min(OBSERVATION_READ_PAGE_BYTES, action.byte_budget ?? OBSERVATION_READ_PAGE_BYTES) : undefined;
  const pages = windowBytes !== undefined ? MAX_BYTE_BUDGET_ADJACENT_TURNS :
    action.kind === "adjacent_turns" ? action.adjacent_turns * 2 : action.kind === "bridge_recall" ? 2 : 1;
  const prefix = action.kind === "bridge_recall" ? 2 : 1;
  // Existing incidence weights already favor the next useful probe. Little is
  // known about realized native cost before the read, so use a small premium.
  const rank = action.kind === "adjacent_turns" ? 1 - 0.001 * (2 - action.adjacent_turns)
    : action.kind === "bridge_recall" ? 1.005 : 1;
  const interval = context.readInterval ?? localReadInterval(action, context.directoryEntries);
  if (interval !== undefined && action.kind !== "bridge_recall" && action.kind !== "adjacent_turns" &&
      action.target.kind === "pinned_source" && versionedPinKey(interval) !== versionedPinKey(action.target)) {
    throw new CoreError("VALIDATION", "Observation read interval does not match the action source pin");
  }
  const logicalBytes = interval === undefined ? windowBytes ?? pages * OBSERVATION_READ_PAGE_BYTES :
    uncoveredPhysicalBytes(mergeVersionedPhysicalIntervals([interval]), context.coverage ?? new Map());
  const key = context.overrides === undefined ? "" : computeActionKey(action);
  const override = typeof context.overrides === "function" ? context.overrides(action, key) : context.overrides?.get(key);
  const quote: ActionCostQuote = {
    ranking_estimate: rank * (context.rankingScale || 1),
    enforceable_execution_prefix: prefix,
    incremental_logical_bytes: logicalBytes,
    estimated_native_io_bytes: pages * OBSERVATION_READ_PAGE_BYTES,
    work_units_estimate: pages,
    repack_verify_deliver_estimate: 1,
    ...override
  };
  for (const [field, value] of Object.entries(quote)) {
    if (!Number.isFinite(value) || value < 0 || (field === "ranking_estimate" && value === 0)) {
      throw new CoreError("VALIDATION", `Invalid observation action quote: ${field}`);
    }
  }
  return quote;
}

function localReadInterval(action: GapLegalAction, directory?: readonly DirectoryClueLike[]): PhysicalByteInterval | undefined {
  if (action.kind === "open_at" && action.target.kind === "pinned_source") {
    return { ...action.target, start_byte: action.byte_offset, end_byte: action.byte_offset + OBSERVATION_READ_PAGE_BYTES };
  }
  if (action.kind !== "open_directory_entry") return undefined;
  const { target } = action;
  const opening = directory?.find((entry) => entry.label === action.label && entry.delivery_id === target.delivery_id &&
    entry.opening?.pin.workspace_id === target.workspace_id &&
    (target.kind !== "pinned_source" || versionedPinKey(entry.opening.pin) === versionedPinKey(target)))?.opening;
  return opening === undefined ? undefined : {
    ...opening.pin, start_byte: opening.start_byte,
    end_byte: opening.end_byte ?? opening.start_byte + OBSERVATION_READ_PAGE_BYTES
  };
}
