import {
  type RecallNavigationWitness,
  type SourceIndexAcquisitionResult,
  type SourceSemanticNominationOccurrence,
  type ObserverAction,
  type ObserverCursor,
  type ObserverPage,
  type QueryInterpretation,
  type Transition,
  type InterpretationNodeCoordinate,
  type RecallTargetRef,
  type SnapshotReadLease,
  type SourceEvidenceRootKind,
  type SourceRepresentation,
  type StagedWarningArray,
  type StoredCosineObligation
} from "@do-soul/alaya-protocol";
import type {
  MeasureStoredPairsInput,
  ObservationMeasurement,
  StoredPairMeasurement,
  StoredPairsMeasurement
} from "./measure-stored.js";
type ProposalMatchReason = NonNullable<import("@do-soul/alaya-protocol").RecallCandidate["source_lookup_reasons"]>[number];
import { CoreError } from "../../../shared/errors.js";

type LexicalObserverPage = Readonly<{
  readonly ids: readonly string[];
  readonly nativeVisits: number;
  readonly nativeBytes: number;
  readonly rowsRead: number;
  readonly bytesRead: number;
  readonly truncated: boolean;
  readonly committedThrough?: string | null;
}>;

export type SourceObserverRow = Readonly<{
  readonly target?: RecallTargetRef;
  readonly interpretation_node?: InterpretationNodeCoordinate;
  readonly object_id: string;
  readonly sourceRevision: string;
  readonly predicates?: Readonly<Record<string, boolean>>;
  readonly observed_at?: string;
  readonly content?: string;
  readonly lifecycle_state?: string;
  readonly retention_state?: string | null;
  readonly scope_class?: string;
  readonly evidence_refs?: readonly string[];
  readonly staged_warnings?: StagedWarningArray;
  readonly valid_from?: string | null;
  readonly valid_to?: string | null;
  readonly dimension?: string;
  readonly domain_tags?: readonly string[];
  readonly created_at?: string;
  readonly last_used_at?: string | null;
}>;

export type SourceObserverPage = Readonly<{
  readonly row: SourceObserverRow | null;
  readonly rowsRead: number;
  readonly bytesRead: number;
  readonly unavailable: boolean;
  readonly resourceLimited?: boolean;
}>;

export type SourceRootObserverRow = Readonly<{
  readonly navigation?: RecallNavigationWitness;
  readonly source_lookup_reasons?: readonly ProposalMatchReason[];
  readonly kind: SourceEvidenceRootKind;
  readonly workspace_id: string;
  readonly root_id: string;
  readonly revision: string;
  readonly digest: string;
  readonly evidence_object_id: string | null;
  readonly evidence_verified?: boolean;
  readonly event_time?: string | null;
  readonly role?: string;
  readonly content?: string;
  readonly content_complete?: boolean;
  readonly content_start?: number;
  readonly content_end?: number;
  readonly retained_extent?: "body" | "excerpt" | "gist";
  readonly source_representation?: SourceRepresentation;
  readonly delivery_boundaries?: import("@do-soul/alaya-protocol").SourceDeliveryBoundaries;
  readonly delivery_fallback_end?: number;
  readonly literal_verdicts?: Readonly<Record<string, "true" | "false" | "unresolved">>;
  readonly original_complete?: boolean;
  readonly scope_class?: string;
  readonly valid_from?: string | null;
  readonly valid_to?: string | null;
  readonly body_erased?: boolean;
}>;

export type SourceRootObserverPage = Readonly<{
  readonly rows: readonly SourceRootObserverRow[];
  readonly nativeVisits: number;
  readonly nativeBytes: number;
  readonly rowsRead: number;
  readonly bytesRead: number;
  readonly metadataBytes?: number;
  readonly nativeWork?: number;
  readonly resourceLimited?: boolean;
  readonly truncated: boolean;
  readonly committedThrough?: string | null;
  readonly unavailable?: boolean;
}>;

export type SourceRootHydrateObserverPage = Readonly<{
  readonly row: SourceRootObserverRow | null;
  readonly rowsRead: number;
  readonly bytesRead: number;
  readonly metadataBytes?: number;
  readonly nativeBytes?: number;
  readonly nativeWork?: number;
  readonly unavailable: boolean;
  readonly resourceLimited?: boolean;
  /** True when the requested source window was clipped by bounded storage, independently of native resource exhaustion. */
  readonly contentWindowClipped?: boolean;
}>;

export type RelationObserverRow = Readonly<{
  readonly assertionId: string;
  readonly sourceObjectId: string;
  readonly targetObjectId: string;
  readonly resultObjectId: string;
  readonly predicate: string;
  readonly validity?: Transition["validity"];
  readonly interpretation_source?: InterpretationNodeCoordinate;
  readonly interpretation_target?: InterpretationNodeCoordinate;
  readonly evidenceRefs?: readonly string[];
  readonly evidenceReceipts?: readonly Readonly<{ evidenceId: string; eventId: string; eventType: string; occurredAt: string }>[];
  readonly sourceObservations?: readonly Readonly<{ source_id: string; source_sha256: string }>[];
  readonly source_revision?: string;
  readonly resolutionKind?: string | null;
  readonly resolvedAt?: string | null;
  readonly source_event_id?: string;
  readonly occurred_at?: string;
}>;

type RelationObserverPage = Readonly<{
  readonly unavailable?: boolean;
  readonly observations: readonly RelationObserverRow[];
  readonly nativeVisits: number;
  readonly nativeBytes: number;
  readonly rowsRead: number;
  readonly bytesRead: number;
  readonly truncated: boolean;
  readonly committedThrough?: string | null;
}>;

type EmbeddingObserverPage = Readonly<{
  readonly objectIds: readonly string[];
  readonly rowVisits: number;
  readonly metadataUtf8Bytes: number;
  readonly truncated: boolean;
  readonly committedThrough?: string | null;
  readonly domainStatus?: "missing" | "unavailable";
}>;

export type NativeSourceNomination = Readonly<{
  result: SourceIndexAcquisitionResult | null;
  witness: readonly SourceSemanticNominationOccurrence[];
  /** Bounded source permutation, separate from factual capture ranks. */
  question_time_order?: readonly string[];
  /** Contiguous original-head keys jointly prefixed by unrestricted lexical and vector lanes. */
  question_time_agreed_prefix?: readonly string[];
  /** Current source-bound, unreviewed observations used by the bounded preference. */
  task_observations?: readonly import("@do-soul/alaya-protocol").QualifiedTaskObservation[];
  /** Evidence statement coverage over admitted roots from original-query statement keys; navigation only. */
  association?: import("../../../source-index/statement-association.js").StatementAssociation;
  /** An explicitly bound source pool can include scoped or proved catalog roots. */
  admitted_roots?: readonly import("@do-soul/alaya-protocol").SourceEvidenceTarget[];
  catalog_positions?: Readonly<Record<string, number>>;
  short_turn_bracket?: Readonly<{ target: import("@do-soul/alaya-protocol").SourceEvidenceTarget;
    body_bytes: number; anchors: readonly [string, string] }>;
  navigation_digests?: Readonly<{ original: string; hint?: string }>;
  /** Acquisition was paid outside field exploration; an explicit retained_bytes still belongs to field memory. */
  charged_by_caller?: true;
  /** Fresh work funded by the ordinary acquisition allowance; absent on a prepaid library capture. */
  acquisition_resources?: SourceIndexAcquisitionResult["resources"];
  retained_bytes?: number;
  /** Optional evidence coverage within retained_bytes; can be discarded before field admission. */
  association_retained_bytes?: number;
}>;

type AdjacentSourceRootsObserverPage = Readonly<{
  readonly rows: readonly Readonly<{
    readonly relation: "prev_round_in_session" | "next_round_in_session";
    readonly step: number;
    readonly row: SourceRootObserverRow;
  }>[];
  readonly rowsRead: number;
  readonly bytesRead: number;
  readonly metadataBytes?: number;
  readonly nativeBytes?: number;
  readonly nativeWork?: number;
  readonly unavailable?: boolean;
  readonly resourceLimited?: boolean;
}>;

export type ContainerInventoryManifest = Readonly<{
  readonly status: "verified_complete" | "unavailable" | "open";
  readonly domainId: string;
  readonly pins: readonly import("@do-soul/alaya-protocol").ScopeInventoryPin[];
  readonly pendingRoundCount: number;
  readonly rowsRead: number;
  readonly bytesRead: number;
  readonly reason?: string;
}>;

export type ObserverMemberIndexSurface = Readonly<{
  readonly member_index: readonly import("@do-soul/alaya-protocol").RecallMemberIndexLine[];
  readonly continuity_by_label?: Readonly<Record<string, import("@do-soul/alaya-protocol").PassageContinuity>>;
  readonly directory_attribution_by_label?: Readonly<Record<string, import("@do-soul/alaya-protocol").PassageDirectoryAttribution>>;
}>;

export type ObserverReaders = Readonly<{
  readonly nominateSources?: (input: Readonly<{
    workspaceId: string; query: string; authorizedScopes: readonly string[] | null;
    budget: { work_units: number; memory_bytes: number };
    funding?: "allowance" | "request";
    /** Query-lease source restriction, carried into acquisition identity and cost. */
    sourceId?: string;
    /** Prepared access hint; a discovery proposal, never proof of relevance. */
    hint?: string;
    questionTime?: import("@do-soul/alaya-protocol").QuestionTimePreference;
    sourceTemplate?: import("@do-soul/alaya-protocol").SourceTemplateProposal;
    sourceTaskObservation?: unknown;
    /** Admitted question-formed evidence conditions; prepared vectors are bound to their exact statements. */
    evidenceConditions?: readonly import("@do-soul/alaya-protocol").EvidenceCondition[];
    evidenceRelation?: "derived";
    /** Private observation context; the same guard also controls task proposal forwarding. */
    taskObservationBlock?: "access_hint" | "source_guard" | "time_window" | "program" | "conditions";
  }>) => NativeSourceNomination;
  /** An admitted Q/H/C package may require a different visible source interval
   * from the native navigation window; this never changes membership or rank. */
  readonly sourceRootPayloadRange?: (target: import("@do-soul/alaya-protocol").SourceEvidenceTarget) =>
    Readonly<{ start_byte: number; end_byte: number }> | undefined;
  readonly sourceRootMetadataByteLimit?: number;
  readonly sourceRootChunkByteLimit?: number;
  readonly permittedTimelessPolicyIds?: () => readonly string[];
  readonly lexical?: (input: Readonly<{
    readonly workspaceId: string;
    readonly query: string;
    readonly limit: number;
    readonly nativeLimit: number;
    readonly afterObjectId: string | null;
  }>) => LexicalObserverPage;
  readonly source?: (input: Readonly<{
    readonly workspaceId: string;
    readonly objectId: string;
    readonly byteLimit?: number;
  }>) => SourceObserverPage;
  readonly sourceRoots?: (input: Readonly<{
    readonly workspaceId: string;
    readonly query?: string;
    readonly limit: number;
    readonly nativeLimit: number;
    readonly workLimit?: number;
    readonly afterCursor: string | null;
    readonly byteLimit?: number;
    readonly nativeByteLimit?: number;
  }>) => SourceRootObserverPage;
  readonly sourceRoot?: (input: Readonly<{
    /** Actual caller phase; absent on older readers means unclassified, not observation. */
    readonly purpose?: "observation" | "payload";
    readonly firstDeliveryUnit?: boolean;
    readonly workspaceId: string;
    readonly rootKind: SourceEvidenceRootKind;
    readonly rootId: string;
    readonly revision?: string;
    readonly digest?: string;
    readonly evidenceObjectId?: string | null;
    readonly workLimit?: number;
    readonly byteLimit?: number;
    readonly nativeByteLimit?: number;
    readonly offset?: number;
  }>) => SourceRootHydrateObserverPage;
  readonly sourceDependencies?: (input: Readonly<{
    target: import("@do-soul/alaya-protocol").SourceEvidenceTarget;
    span: readonly [number, number]; authorizedScopes: readonly string[] | null;
    budget: import("@do-soul/alaya-protocol").SourceSemanticResourceBudget;
    byteLimit?: number;
    continuation?: Readonly<{ reference: import("@do-soul/alaya-protocol").HostSourceDependency;
      start_offset: number; source_occurrence_id: string; source_span: readonly [number, number] }>;
  }>) => import("../../runtime/source-dependency-delivery.js").SourceDependencyDeliveryRead;
  readonly sourceHostInventory?: (input: Readonly<{
    readonly workspaceId: string;
    readonly rootId: string;
    readonly sourceVersion: string;
    readonly contentDigest: string;
    readonly authorizedScopes: readonly import("@do-soul/alaya-protocol").SourceScopeClass[] | null | undefined;
    readonly workLimit: number;
    readonly nativeByteLimit: number;
    readonly memoryLimit: number;
  }>) => Readonly<{
    readonly status: "unknown" | "captured" | "unavailable" | "resource_limited" | "invalid";
    readonly inventory?: import("@do-soul/alaya-protocol").HostOccurrenceInventory;
    readonly rowsRead: number;
    readonly nativeBytes: number;
    readonly work: number;
    readonly memory: number;
  }>;
  readonly relation?: (input: Readonly<{
    readonly workspaceId: string;
    readonly subject: string | null;
    readonly predicate: string;
    readonly limit: number;
    readonly nativeLimit: number;
    readonly afterAssertionId: string | null;
    readonly byteLimit?: number;
    readonly asOf?: string;
  }>) => RelationObserverPage;
  readonly relationKinds?: (input: Readonly<{
    readonly workspaceId: string;
    readonly subject: string | null;
    readonly limit?: number;
    readonly asOf?: string;
  }>) => readonly string[];
  readonly snapshotPin?: (workspaceId: string) => Readonly<{
    readonly source_revision: string;
    readonly applied_at?: string;
  }>;
  readonly embeddingIds?: (input: Readonly<{
    readonly workspaceId: string;
    readonly afterObjectId: string | null;
    readonly maxRows: number;
    readonly byteLimit?: number;
    readonly modelId?: string;
    readonly profile?: StoredCosineObligation;
  }>) => EmbeddingObserverPage;
  readonly measureStoredPair?: (input: Readonly<{
    readonly workspaceId: string;
    readonly objectId: string;
    readonly queryDigest: string;
    readonly profile?: StoredCosineObligation;
    readonly byteLimit?: number;
    readonly workLimit?: number;
  }>) => StoredPairMeasurement;
  readonly measureStoredPairs?: (input: MeasureStoredPairsInput) => StoredPairsMeasurement;
  readonly adjacentSourceRoots?: (input: Readonly<{
    readonly workspaceId: string;
    readonly rootId: string;
    readonly steps: 1 | 2;
    readonly asOf: string;
    readonly byteLimit: number;
    readonly adjacentWindow?: "byte_budget";
    readonly byteBudget?: number;
    readonly maxWindowSteps?: number;
    readonly isCovered?: (target: import("@do-soul/alaya-protocol").SourceEvidenceTarget, bodyBytes: number) => boolean;
    readonly nativeByteLimit?: number;
    readonly workLimit?: number;
    readonly authorizedScopes: readonly string[] | null | undefined;
  }>) => AdjacentSourceRootsObserverPage;
  readonly containerInventory?: (input: Readonly<{
    readonly workspaceId: string;
    readonly domainId: string;
    readonly authorizedScopes: readonly string[] | null | undefined;
    readonly proposedPins?: readonly import("@do-soul/alaya-protocol").ScopeInventoryPin[];
    readonly workLimit?: number;
    readonly nativeByteLimit?: number;
  }>) => ContainerInventoryManifest;
  readonly renderMemberIndex?: (input: Readonly<{
    readonly deliveredRootIds: readonly string[];
    readonly deliveredSourceEntries?: readonly Readonly<{ readonly label: string; readonly rootId: string }>[];
    readonly shownCount: number;
    readonly isPassage: boolean;
  }>) => ObserverMemberIndexSurface | undefined;
}>;

export type ObserverWorkReceipt = Readonly<{
  readonly work_units: number;
  readonly residual_work_units: number;
  readonly native_visits: number;
  readonly bytes_read: number;
}>;

export type ObserveConditionalFieldInput = Readonly<{
  readonly on_failure_work?: (work: Readonly<{ native_visits: number; native_bytes: number }>) => void;
  readonly on_atomic_work_block?: (required: number) => void;
  readonly measurement_profile?: StoredCosineObligation;
  readonly lease: SnapshotReadLease;
  readonly action: ObserverAction;
  readonly cursor: ObserverCursor;
  readonly query: QueryInterpretation;
  readonly workspace_id: string;
  readonly readers: ObserverReaders;
  readonly seed_query?: string;
  readonly relation_subject?: string | null;
  readonly relation_kind?: string;
  readonly authorized_scopes?: readonly string[] | null;
  readonly permitted_timeless_policy_ids?: readonly string[];
  readonly anchor_object_ids?: readonly string[];
  readonly object_observed_at?: Readonly<Record<string, string>>;
  readonly page_limit?: number;
  readonly as_of?: string;
  readonly model_id?: string;
  readonly measurement_id?: string;
  readonly expected_model_id?: string;
  readonly expected_source_revision?: string;
  readonly source_byte_limit?: number;
}>;

export const DEFAULT_SOURCE_BYTE_LIMIT = 65_536;
/** Spare work `collectObserved` needs after native visits before hydrating one identity. */
export const SOURCE_IDENTITY_HYDRATE_RESERVE = 4;

/** One native identity visit followed by the optional singleton source read. */
export function sourceIdentityObservationWork(readers: Pick<ObserverReaders, "source">): number {
  return 1 + (readers.source === undefined ? 0 : SOURCE_IDENTITY_HYDRATE_RESERVE);
}

/** rowsRead counts native visits, including metadata and revision checks, not objects. */
export function validateSourceObserverPage(page: SourceObserverPage,
  onFailure?: (work: Readonly<{ native_visits?: number; native_bytes?: number }>) => void): SourceObserverPage {
  if (!Number.isSafeInteger(page.rowsRead) || page.rowsRead < 0 || page.rowsRead > SOURCE_IDENTITY_HYDRATE_RESERVE
    || !Number.isSafeInteger(page.bytesRead) || page.bytesRead < 0) {
    const visits = Number.isSafeInteger(page.rowsRead) && page.rowsRead >= 0 ? page.rowsRead : undefined;
    const bytes = Number.isSafeInteger(page.bytesRead) && page.bytesRead >= 0 ? page.bytesRead : undefined;
    onFailure?.({ ...(visits === undefined ? {} : { native_visits: visits }),
      ...(bytes === undefined ? {} : { native_bytes: bytes }) });
    throw new CoreError("OBLIGATION_VIOLATION", "source reader exceeded its singleton hydration reserve", {
      details: { source_read: { native_visits: visits ?? null, native_bytes: bytes ?? null } }
    });
  }
  return page;
}

/** Native work includes metadata/revision visits; source objects remain singleton. */
export function sourceNativeReadCounts(page: SourceObserverPage) {
  return { native_visits: page.rowsRead, native_rows: page.rowsRead > 0 && page.row !== null ? 1 : 0,
    native_bytes: page.bytesRead };
}

export type ObserverActionResult = Readonly<{
  readonly page: ObserverPage;
  readonly work: ObserverWorkReceipt;
  readonly measurements?: readonly ObservationMeasurement[];
  readonly source_roots?: readonly SourceRootObserverRow[];
  readonly lookup_reasons?: readonly ProposalMatchReason[];
}>;
