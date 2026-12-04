import {
  AlayaError,
  EvidenceTextDisclosuresSchema,
  resolveOpenPointerAdjacency,
  SoulOpenPointerResponseSchema,
  sourceDisclosure,
  sourceRecallTarget,
  type EvidenceTextDisclosures,
  type SourceEvidenceTarget,
  type SourceOpenTarget,
  type SourceRepresentation,
  type SoulOpenPointerResponse
} from "@do-soul/alaya-protocol";
import { CoreError } from "../shared/errors.js";
import { projectSourceDisclosure } from "../recall/runtime/source-disclosure.js";

type OpenSourceRootRow = Readonly<{
  readonly kind: "source_record" | "evidence_capsule";
  readonly workspace_id: string;
  readonly root_id: string;
  readonly revision: string;
  readonly digest: string;
  readonly evidence_object_id: string | null;
  readonly event_time: string | null;
  readonly content?: string;
  readonly content_start: number;
  readonly content_end: number;
  readonly content_complete: boolean;
  readonly original_complete: boolean;
  readonly retained_extent: "body" | "excerpt" | "gist";
  readonly source_representation?: SourceRepresentation;
  readonly scope_class?: string;
  readonly valid_from?: string | null;
  readonly valid_to?: string | null;
}>;

type AdjacentSourceRootEntry = Readonly<{
  readonly relation: "prev_round_in_session" | "next_round_in_session";
  readonly step: number;
  readonly row: OpenSourceRootRow;
}>;

type OpenCurrentSourceTargetResult =
  | { readonly status: "ok"; readonly row: OpenSourceRootRow }
  | { readonly status: "not_found" }
  | { readonly status: "conflict"; readonly reason: string }
  | { readonly status: "unavailable"; readonly reason: string };

export type SourceTargetReadStats = Readonly<{
  readonly nativeVisits: number;
  readonly bytesRead: number;
  readonly rowVisits: number;
}>;

export type SourceTargetReadAllowance = Readonly<{
  readonly workLimit?: number;
  readonly nativeByteLimit?: number;
}>;

export type SourceTargetOpenPort = Readonly<{
  openCurrentSourceTarget?(
    workspaceId: string,
    target: SourceEvidenceTarget,
    byteLimit?: number,
    offset?: number,
    onRead?: (read: SourceTargetReadStats) => void,
    allowance?: SourceTargetReadAllowance,
    adjacentWindow?: "byte_budget"
  ): OpenCurrentSourceTargetResult | Promise<OpenCurrentSourceTargetResult>;
  readAdjacentSourceTargets?(input: Readonly<{
    readonly workspaceId: string;
    readonly rootId: string;
    readonly steps?: 0 | 1 | 2;
    readonly beforeSteps?: number;
    readonly afterSteps?: number;
    readonly adjacentWindow?: "byte_budget";
    readonly asOf: string;
    readonly remainingByteBudget: number;
    readonly anchorScopeClass?: string | null;
    readonly onRead?: (read: SourceTargetReadStats) => void;
    readonly onResourceLimited?: () => void;
    readonly allowance?: SourceTargetReadAllowance;
  }>): readonly AdjacentSourceRootEntry[] | Promise<readonly AdjacentSourceRootEntry[]>;
  isCurrentTarget(
    workspaceId: string,
    target: SourceEvidenceTarget
  ): Promise<boolean> | boolean;
  hydrate?(
    workspaceId: string,
    target: SourceEvidenceTarget,
    byteLimit?: number,
    offset?: number,
    nativeByteLimit?: number,
    workLimit?: number
  ): Readonly<{
    readonly row: OpenSourceRootRow | null;
    readonly unavailable: boolean;
    readonly resourceLimited?: boolean;
    readonly rowsRead?: number;
    readonly bytesRead?: number;
    readonly metadataBytes?: number;
    readonly nativeWork?: number;
  }> | Promise<Readonly<{
    readonly row: OpenSourceRootRow | null;
    readonly unavailable: boolean;
    readonly resourceLimited?: boolean;
    readonly rowsRead?: number;
    readonly bytesRead?: number;
    readonly metadataBytes?: number;
    readonly nativeWork?: number;
  }>>;
}>;

const DEFAULT_OPEN_SOURCE_BYTE_BUDGET = 65_536;
const SOURCE_OPEN_NATIVE_RESERVATION = 32_768;
// One allowance covers the anchor and all inspected edges, source heads, and chunks.
const BYTE_WINDOW_READ_ALLOWANCE = { workLimit: 4_096, nativeByteLimit: 10 * 1024 * 1024 };

/**
 * Shared workspace-scoped owner for opening `source_target` handles via
 * `SqliteSourceRootRecallReader.hydrate` without minting a memory ID.
 */
export async function openWorkspaceSourceTarget(input: Readonly<{
  readonly reader: SourceTargetOpenPort;
  readonly workspaceId: string;
  readonly sourceTarget: SourceOpenTarget;
  readonly startOffset?: number;
  readonly byteBudget?: number;
  readonly adjacentTurns?: number;
  readonly adjacentBefore?: number;
  readonly adjacentAfter?: number;
  readonly adjacentWindow?: "byte_budget";
  readonly evaluatedAsOf: string;
  readonly onRead?: (read: SourceTargetReadStats) => void;
  readonly allowance?: SourceTargetReadAllowance;
}>): Promise<SoulOpenPointerResponse> {
  const adjacency = resolveOpenPointerAdjacency({
    adjacent_window: input.adjacentWindow, adjacent_turns: input.adjacentTurns,
    adjacent_before: input.adjacentBefore, adjacent_after: input.adjacentAfter,
    start_offset: input.startOffset, byte_budget: input.byteBudget
  });
  if (adjacency !== undefined && "issue" in adjacency && adjacency.issue !== undefined) {
    throw new AlayaError("VALIDATION", adjacency.issue.message);
  }
  const window = adjacency !== undefined && "adjacentWindow" in adjacency ? adjacency.adjacentWindow : undefined;
  const steps = input.adjacentTurns === 1 || input.adjacentTurns === 2 ? input.adjacentTurns : 0;
  const directional = adjacency !== undefined && "beforeSteps" in adjacency && adjacency.beforeSteps !== undefined ? adjacency : undefined;
  const adjacentSteps = directional ?? { steps } as const;
  const byteBudget = input.byteBudget ?? DEFAULT_OPEN_SOURCE_BYTE_BUDGET;
  const startOffset = input.startOffset ?? 0;
  const remainingAllowance = window === undefined ? undefined : {
    workLimit: Math.min(input.allowance?.workLimit ?? Infinity, BYTE_WINDOW_READ_ALLOWANCE.workLimit),
    nativeByteLimit: Math.min(input.allowance?.nativeByteLimit ?? Infinity, BYTE_WINDOW_READ_ALLOWANCE.nativeByteLimit)
  };
  const reportAnchorRead = remainingAllowance === undefined ? input.onRead : (read: SourceTargetReadStats) => {
    remainingAllowance.workLimit = Math.max(0, remainingAllowance.workLimit - read.nativeVisits);
    remainingAllowance.nativeByteLimit = Math.max(0, remainingAllowance.nativeByteLimit - read.bytesRead);
    input.onRead?.(read);
  };
  // Workspace scope comes strictly from the trusted context, never from caller payloads.
  const scopedTarget = sourceRecallTarget({
    workspace_id: input.workspaceId,
    root_kind: input.sourceTarget.root_kind,
    root_id: input.sourceTarget.root_id,
    source_version: input.sourceTarget.source_version,
    content_digest: input.sourceTarget.content_digest,
    evidence_object_id: input.sourceTarget.evidence_object_id ?? null
  });
  const outcome = await readCurrentTarget(
    input.reader, input.workspaceId, scopedTarget, byteBudget, startOffset,
    reportAnchorRead, remainingAllowance ?? input.allowance, window
  );
  if (outcome.status === "not_found") {
    throw new CoreError("NOT_FOUND", `Pointer source target not found: ${scopedTarget.root_id}`);
  }
  if (outcome.status === "conflict") {
    throw new CoreError("CONFLICT", `Pointer source target is unavailable: ${outcome.reason}`);
  }
  if (outcome.status === "unavailable") {
    const code = outcome.reason === "resource_limited" ? "RESOURCE_EXHAUSTED" : "UNAVAILABLE";
    throw new AlayaError(code, `Pointer source target read could not complete: ${outcome.reason}`);
  }
  if (window === undefined && !outcome.row.content_complete && outcome.row.content_end === startOffset) {
    throw new AlayaError("VALIDATION", "byte_budget cannot fit the UTF-8 character at start_offset.");
  }
  const primaryBytes = Buffer.byteLength(outcome.row.content ?? "", "utf8");
  const remainingBytes = Math.max(0, byteBudget - primaryBytes);
  const wantsNeighbors = window === undefined
    ? (directional === undefined ? steps > 0 : directional.beforeSteps + directional.afterSteps > 0)
    : outcome.row.content_complete;
  const allowance = remainingAllowance ?? input.allowance;
  const adjacentEntries =
    wantsNeighbors && remainingBytes > 0 && outcome.row.kind === "source_record" && input.reader.readAdjacentSourceTargets !== undefined
      ? await input.reader.readAdjacentSourceTargets({
          workspaceId: input.workspaceId,
          rootId: outcome.row.root_id,
          ...(window === undefined ? adjacentSteps : {
            adjacentWindow: window,
            onResourceLimited: () => { throw new AlayaError("RESOURCE_EXHAUSTED", "Source window storage allowance exhausted."); }
          }),
          asOf: input.evaluatedAsOf,
          remainingByteBudget: remainingBytes,
          ...(outcome.row.scope_class === undefined ? {} : { anchorScopeClass: outcome.row.scope_class }),
          ...(input.onRead === undefined ? {} : { onRead: input.onRead }),
          ...(allowance === undefined ? {} : { allowance })
        })
      : [];
  return buildSourceOpenPointerResponse(outcome.row, input.workspaceId, input.evaluatedAsOf, adjacentEntries, window !== undefined);
}

async function readCurrentTarget(
  reader: SourceTargetOpenPort,
  workspaceId: string,
  target: SourceEvidenceTarget,
  byteBudget: number,
  startOffset: number,
  onRead?: (read: SourceTargetReadStats) => void,
  allowance?: SourceTargetReadAllowance,
  adjacentWindow?: "byte_budget"
): Promise<OpenCurrentSourceTargetResult> {
  if (reader.openCurrentSourceTarget !== undefined) {
    return await reader.openCurrentSourceTarget(workspaceId, target, byteBudget, startOffset, onRead, allowance,
      ...(adjacentWindow === undefined ? [] as const : [adjacentWindow] as const));
  }
  if (reader.hydrate === undefined) {
    throw new AlayaError("UNAVAILABLE", "Source target reader is not available.");
  }
  if (allowance?.workLimit !== undefined && allowance.workLimit < 1) {
    return { status: "unavailable", reason: "resource_limited" };
  }
  const current = await reader.isCurrentTarget(workspaceId, target);
  if (!current) return { status: "not_found" };
  const nativeLimit = allowance?.nativeByteLimit ?? (byteBudget + SOURCE_OPEN_NATIVE_RESERVATION);
  const page = await reader.hydrate(
    workspaceId,
    target,
    byteBudget,
    startOffset,
    nativeLimit,
    allowance?.workLimit
  );
  if (page.row !== null && !page.unavailable) {
    onRead?.({
      nativeVisits: Math.max(1, page.nativeWork ?? page.rowsRead ?? 1),
      bytesRead: (page.bytesRead ?? Buffer.byteLength(page.row.content ?? "", "utf8")) + (page.metadataBytes ?? 0),
      rowVisits: page.rowsRead ?? 1
    });
  }
  if (page.row !== null && !page.unavailable) {
    return { status: "ok", row: page.row };
  }
  if (page.resourceLimited && !page.unavailable) {
    return { status: "unavailable", reason: "resource_limited" };
  }
  return { status: "not_found" };
}

function buildSourceOpenPointerResponse(
  row: OpenSourceRootRow,
  workspaceId: string,
  evaluatedAsOf: string,
  adjacentEntries: readonly AdjacentSourceRootEntry[],
  includeEmptyAdjacentContext: boolean
): SoulOpenPointerResponse {
  const { target, ...projection } = projectOpenedRow(row, workspaceId, evaluatedAsOf);
  const textDisclosures = buildTextDisclosures(row, projection.source_disclosure, evaluatedAsOf);
  const adjacentContext = adjacentEntries.map(({ row: adjacent, relation, step }) => ({
    relation, step, ...projectOpenedRow(adjacent, workspaceId, evaluatedAsOf)
  }));
  return SoulOpenPointerResponseSchema.parse({
    object_kind: "source_evidence",
    target,
    content: {
      object_kind: "source_evidence", schema_version: 1, domain_tags: [], evidence_refs: [],
      text_disclosures: textDisclosures, ...projection
    },
    ...(adjacentContext.length === 0 && !includeEmptyAdjacentContext ? {} : { adjacent_context: adjacentContext })
  });
}

function projectOpenedRow(row: OpenSourceRootRow, workspaceId: string, evaluatedAsOf: string) {
  const span = {
    content_start: row.content_start,
    content_end: row.content_end,
    retained_extent: row.retained_extent,
    content_complete: row.content_complete,
    original_complete: row.original_complete
  } as const;
  const target = sourceRecallTarget({
    workspace_id: workspaceId,
    root_kind: row.kind,
    root_id: row.root_id,
    source_version: row.revision,
    content_digest: row.digest,
    evidence_object_id: row.evidence_object_id,
    span
  });
  const disclosure = projectSourceDisclosure({
    material_kind: row.kind === "source_record"
      ? "original_body"
      : row.retained_extent === "gist"
        ? "retained_gist"
        : "retained_excerpt",
    evaluated_as_of: evaluatedAsOf,
    source: {
      event_time: row.event_time,
      valid_from: row.valid_from,
      valid_to: row.valid_to,
      ...(row.source_representation === undefined ? {} : { source_representation: row.source_representation })
    },
    proof_use: "source_only"
  });
  const disclosedTime = sourceDisclosure(disclosure).source_time;
  return {
    target, span, content: row.content || null, source_disclosure: disclosure,
    ...(disclosedTime === undefined ? {} : { source_time: disclosedTime })
  };
}

function buildTextDisclosures(
  row: OpenSourceRootRow,
  contentDisclosure: ReturnType<typeof projectSourceDisclosure>,
  evaluatedAsOf: string
): EvidenceTextDisclosures {
  const gistDisclosure = row.kind === "evidence_capsule" && row.retained_extent === "gist"
    ? contentDisclosure
    : projectSourceDisclosure({ material_kind: "retained_gist", evaluated_as_of: evaluatedAsOf });
  return EvidenceTextDisclosuresSchema.parse({
    content: contentDisclosure,
    gist: gistDisclosure,
    ...(row.kind === "evidence_capsule" && row.retained_extent === "excerpt"
      ? { excerpt: contentDisclosure }
      : {})
  });
}
