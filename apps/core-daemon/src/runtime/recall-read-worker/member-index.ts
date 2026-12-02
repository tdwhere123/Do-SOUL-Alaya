import {
  fieldContractSha256, sourceFactsSatisfyFilters, sourceObservationRowEligible, statementKeyCosine,
  type ObserverReaders, type OrdinarySourceFilters
} from "@do-soul/alaya-core";
import {
  SourceSemanticResourceExhausted, SourceSemanticResourceLedger,
  type PassageDirectoryAttribution, type RecallMemberIndexLine, type SourceIndexTarget, type SourceSemanticResourceBudget
} from "@do-soul/alaya-protocol";
import { SqliteFieldSourceRecordRepo, type SqliteSourceIndexRepository, type StorageDatabase } from "@do-soul/alaya-storage";
import { collectSoftStructuralNeighbors, type StructuralMemberScope } from "./member-index-neighbors.js";

/** Roots shown on a first page with its member index (ranked results included). */
export const MEMBER_INDEX_ROOTS = 32;
/** Roots refused only by the nomination limit that acquisition lists beyond its pool. */
export const MEMBER_INDEX_OVERFLOW = 16;
export const MEMBER_INDEX_LINE_BYTES = 218;
/** All member reads of one first page; exhaustion ends the list, it never shortens the ranked page. */
const MEMBER_INDEX_BUDGET: SourceSemanticResourceBudget = { work_units: 8_000_000, memory_bytes: 64 * 1024 * 1024 };

export type MemberIndexInputs = Readonly<{
  pool: readonly SourceIndexTarget[];
  overflow: readonly SourceIndexTarget[];
  neighbors?: readonly SourceIndexTarget[];
  conditions: readonly Float32Array[];
  vectors: Readonly<{ generation_id: string; dimensions: number }> | null;
  database?: StorageDatabase;
  includeAttribution?: boolean;
}>;

type Listing = ReturnType<SqliteSourceIndexRepository["readMemberListing"]>;
type Statement = Extract<Listing, { status: "ready" }>["statements"][number];

export function clipUtf8(text: string, bytes: number): string {
  const prefix = clippedUtf8Prefix(text, bytes);
  return prefix === text ? text : prefix + "…";
}

function clippedUtf8Prefix(text: string, bytes: number): string {
  const encoded = Buffer.from(text, "utf8");
  if (encoded.length <= bytes) return text;
  let end = bytes;
  while (end > 0 && (encoded[end]! & 0xc0) === 0x80) end--;
  return encoded.subarray(0, end).toString("utf8").trimEnd();
}

/** Best cosine to any condition; null when the key vector or every condition is unavailable. */
function score(statement: Statement, conditions: readonly Float32Array[]): number | null {
  if (statement.embedding === null) return null;
  let best: number | null = null;
  for (const condition of conditions) {
    if (condition.length !== statement.embedding.length) continue;
    const value = statementKeyCosine(statement.embedding, condition);
    if (Number.isFinite(value) && (best === null || value > best)) best = value;
  }
  return best;
}

function memberSourceTarget(source: SourceIndexTarget): RecallMemberIndexLine["source_target"] {
  return {
    root_kind: source.target.root_kind,
    root_id: source.target.root_id,
    source_version: source.target.source_version,
    content_digest: source.target.content_digest,
    evidence_object_id: source.target.evidence_object_id
  };
}

type RenderedMemberLineResult = Readonly<{
  readonly line: RecallMemberIndexLine;
  readonly attribution: PassageDirectoryAttribution;
}>;

/** Prefer condition-scored statements, then the first message or a guarded source prefix. */
function renderLineWithAttribution(listing: Listing, inputs: MemberIndexInputs, source: SourceIndexTarget, label: string,
  inPool: boolean, ledger: SourceSemanticResourceLedger): RenderedMemberLineResult | null {
  if (source.target.kind !== "source_evidence") return null;
  const includeAttribution = inputs.includeAttribution === true;
  if (listing.status === "ready") {
    const rows = listing.statements.map(statement => ({ statement, score: score(statement, inputs.conditions) }));
    rows.sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity)
      || (a.statement.message_id < b.statement.message_id ? -1 : a.statement.message_id > b.statement.message_id ? 1 : 0));
    const parts: string[] = [], shown = new Set<string>(), displayedStatements: Statement[] = [];
    for (const { statement } of rows) {
      const text = (statement.role === "assistant" ? "assistant said " : "") + statement.text.trim();
      if (text.length === 0 || shown.has(text)) continue;
      shown.add(text); parts.push(text);
      displayedStatements.push(statement);
    }
    const statements = parts.length > 0;
    const text = statements ? parts.join("; ") : listing.first_message?.trim();
    if (text) {
      const prefix = clippedUtf8Prefix(text, MEMBER_INDEX_LINE_BYTES);
      let attribution: PassageDirectoryAttribution = { status: "unavailable" };
      if (includeAttribution) {
        if (statements) {
          let start = 0;
          const visible = displayedStatements.filter((_statement, index) => {
            const contributes = start < prefix.length;
            start += parts[index]!.length + 2;
            return contributes;
          });
          attribution = resolveStatementsAttribution(visible);
        } else if ("first_message_attribution" in listing && listing.first_message_attribution !== undefined) {
          attribution = {
            status: "quoted",
            ...(listing.first_message_attribution.recorded_role == null
              ? {}
              : { recorded_role: listing.first_message_attribution.recorded_role }),
            opening_quote: listing.first_message_attribution.opening_quote,
            start_byte: listing.first_message_attribution.start_byte,
            end_byte: listing.first_message_attribution.end_byte
          };
        }
      }
      return {
        line: {
          label,
          root_id: source.target.root_id,
          date: listing.event_time === null ? null : listing.event_time.slice(0, 10),
          line: prefix === text ? text : prefix + "…",
          producer: statements ? "source-statements-v1" : "first-message",
          in_pool: inPool,
          source_target: memberSourceTarget(source)
        },
        attribution
      };
    }
  }
  const fallback = retainedSourceText(inputs.database, source, ledger);
  if (fallback.length === 0) return null;
  return {
    line: {
      label,
      root_id: source.target.root_id,
      date: null,
      line: clipUtf8(fallback, MEMBER_INDEX_LINE_BYTES),
      producer: "first-message",
      in_pool: inPool,
      source_target: memberSourceTarget(source)
    },
    attribution: { status: "unavailable" }
  };
}

function resolveStatementsAttribution(displayedStatements: readonly Statement[]): PassageDirectoryAttribution {
  if (displayedStatements.length === 0) return { status: "unavailable" };
  const first = displayedStatements[0]!;
  if (
    !("opening_quote" in first) ||
    typeof first.opening_quote !== "string" ||
    first.opening_quote.length === 0 ||
    typeof first.start_byte !== "number" ||
    typeof first.end_byte !== "number"
  ) {
    return { status: "unavailable" };
  }
  const singleOccurrence = displayedStatements.every(
    (s) =>
      "start_byte" in s &&
      "end_byte" in s &&
      s.start_byte === first.start_byte &&
      s.end_byte === first.end_byte &&
      s.message_id === first.message_id
  );
  if (!singleOccurrence) return { status: "unavailable" };
  return {
    status: "quoted",
    ...(first.role === null ? {} : { recorded_role: first.role }),
    opening_quote: first.opening_quote,
    start_byte: first.start_byte,
    end_byte: first.end_byte
  };
}

/** Members after the delivered page: remaining pool, then Soft structural neighbors, then overflow. */
export function renderMemberIndex(repository: Pick<SqliteSourceIndexRepository, "readMemberListing">, inputs: MemberIndexInputs,
  delivered: ReadonlySet<string>, shown: number): readonly RecallMemberIndexLine[] {
  return renderMemberIndexWithAttribution(repository, inputs, delivered, shown).lines;
}

export function renderMemberIndexWithAttribution(
  repository: Pick<SqliteSourceIndexRepository, "readMemberListing">,
  inputs: MemberIndexInputs,
  delivered: ReadonlySet<string>,
  shown: number,
  ledger = new SourceSemanticResourceLedger(MEMBER_INDEX_BUDGET)
): Readonly<{
  readonly lines: readonly RecallMemberIndexLine[];
  readonly attributionByLabel: Readonly<Record<string, PassageDirectoryAttribution>>;
}> {
  const rootOf = (source: SourceIndexTarget) => source.target.kind === "source_evidence" ? source.target.root_id : null;
  const members: { source: SourceIndexTarget; pool: boolean }[] = [], seen = new Set(delivered);
  for (const [sources, pool] of [
    [inputs.pool, true], [inputs.neighbors ?? [], false], [inputs.overflow, false]
  ] as const) {
    for (const source of sources) {
      const root = rootOf(source);
      if (root === null || seen.has(root)) continue;
      seen.add(root); members.push({ source, pool });
    }
  }
  const listingVectors = inputs.conditions.length > 0 ? inputs.vectors : null;
  const includeAttribution = inputs.includeAttribution === true;
  const lines: RecallMemberIndexLine[] = [];
  const attributionByLabel: Record<string, PassageDirectoryAttribution> = {};
  for (const member of members) {
    if (shown + lines.length >= MEMBER_INDEX_ROOTS) break;
    const listing = includeAttribution
      ? repository.readMemberListing(
          member.source,
          listingVectors,
          { work_units: ledger.work, memory_bytes: ledger.bytes },
          { includeAttribution: true }
        )
      : repository.readMemberListing(
          member.source,
          listingVectors,
          { work_units: ledger.work, memory_bytes: ledger.bytes }
        );
    try {
      ledger.charge(listing.resources.work, listing.resources.memory_bytes, "member index listing");
      if (listing.status === "resource_limited") break;
      const label = `R${String(shown + lines.length + 1).padStart(2, "0")}`;
      const rendered = renderLineWithAttribution(listing, inputs, member.source, label, member.pool, ledger);
      if (rendered !== null) {
        lines.push(rendered.line);
        if (includeAttribution) attributionByLabel[label] = rendered.attribution;
      }
    }
    catch (error) {
      if (error instanceof SourceSemanticResourceExhausted) break;
      throw error;
    }
  }
  return { lines, attributionByLabel };
}

function retainedSourceText(database: StorageDatabase | undefined, source: SourceIndexTarget,
  ledger: SourceSemanticResourceLedger): string {
  if (database === undefined || source.target.root_kind !== "source_record") return "";
  const target = source.target;
  const records = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
  ledger.charge(1, 0, "member source currentness");
  if (records.readTargetAvailability(target.workspace_id, target.root_id) !== "ok") return "";
  const prefix = records.findByIdBounded(target.workspace_id, target.root_id, MEMBER_INDEX_LINE_BYTES, 0, {
    workLimit: ledger.work, nativeByteLimit: ledger.bytes
  });
  if (prefix === null) return "";
  ledger.charge(1 + prefix.dependencyWork, prefix.nativeBytes + prefix.metadataBytes, "member source prefix");
  const row = prefix.record;
  return !prefix.resourceLimited && row?.source_version === target.source_version && row.content_digest === target.content_digest
    ? row.source_body?.trim() ?? "" : "";
}

type PageMemberIndexInput = StructuralMemberScope & Readonly<{
  delivered: ReadonlySet<string>;
  shown: number;
  memberInputs: MemberIndexInputs;
  readSourceRoot?: ObserverReaders["sourceRoot"];
}>;

function filterPinnedMembers(
  sources: readonly SourceIndexTarget[], input: PageMemberIndexInput, filters: OrdinarySourceFilters,
  ledger: SourceSemanticResourceLedger
): readonly SourceIndexTarget[] {
  const eligible: SourceIndexTarget[] = [];
  for (const source of sources) {
    const target = source.target;
    if (target.kind !== "source_evidence" || target.workspace_id !== input.workspaceId) continue;
    const page = input.readSourceRoot?.({
      workspaceId: input.workspaceId, rootKind: target.root_kind, rootId: target.root_id,
      revision: target.source_version, digest: target.content_digest, evidenceObjectId: target.evidence_object_id,
      byteLimit: 1, workLimit: ledger.work, nativeByteLimit: ledger.bytes
    });
    if (page === undefined) break;
    ledger.charge(Math.max(1, page.nativeWork ?? page.rowsRead),
      Math.max(page.nativeBytes ?? 0, page.bytesRead + (page.metadataBytes ?? 0)), "member source filter facts");
    if (page.unavailable || page.row === null || !sourceObservationRowEligible(input.authorizedScopes, input.asOf, page.row)) continue;
    const { kind, event_time } = page.row;
    if (sourceFactsSatisfyFilters(filters, { root_kind: kind, event_time }) === "true") eligible.push(source);
  }
  return eligible;
}

export function renderPageMemberIndex(
  repository: Pick<SqliteSourceIndexRepository, "readMemberListing">,
  database: StorageDatabase,
  input: PageMemberIndexInput
): readonly RecallMemberIndexLine[] {
  return renderPageMemberIndexWithAttribution(repository, database, input).lines;
}

export function renderPageMemberIndexWithAttribution(
  repository: Pick<SqliteSourceIndexRepository, "readMemberListing">,
  database: StorageDatabase,
  input: PageMemberIndexInput
): Readonly<{
  readonly lines: readonly RecallMemberIndexLine[];
  readonly attributionByLabel: Readonly<Record<string, PassageDirectoryAttribution>>;
}> {
  const inReadSnapshot = <T>(fn: () => T): T =>
    database.connection.inTransaction ? fn() : database.connection.transaction(fn)();
  return inReadSnapshot(() => {
    const ledger = new SourceSemanticResourceLedger(MEMBER_INDEX_BUDGET);
    const filters = input.sourceFilters;
    const hasFilters = filters !== undefined && (filters.since !== undefined || filters.until !== undefined
      || (filters.dimension_filter?.length ?? 0) > 0 || (filters.domain_tag_filter?.length ?? 0) > 0);
    let { pool, overflow } = input.memberInputs;
    if (hasFilters) {
      try {
        pool = filterPinnedMembers(pool, input, filters, ledger);
        overflow = filterPinnedMembers(overflow, input, filters, ledger);
      } catch (error) {
        if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
        return { lines: [], attributionByLabel: {} };
      }
    }
    const poolRoots = pool.flatMap(source => source.target.kind === "source_evidence" ? [source.target.root_id] : []);
    const exclude = new Set([...input.delivered, ...poolRoots]);
    const neighbors = collectSoftStructuralNeighbors(database, {
      ...input, sourceFilters: hasFilters ? filters : undefined, anchors: [...exclude], exclude
    });
    return renderMemberIndexWithAttribution(repository, { ...input.memberInputs, pool, neighbors, overflow, database },
      input.delivered, input.shown, ledger);
  });
}
