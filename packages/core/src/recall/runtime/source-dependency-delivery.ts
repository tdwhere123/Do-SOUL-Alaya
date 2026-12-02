import {
  HOST_DEPENDENCY_EXPOSURE_LIMIT, SourceSemanticResourceExhausted, SourceSemanticResourceLedger,
  canonicalJson, hostOccurrenceIsMessage,
  type HostDependencyExposure, type HostSourceDependency, type SourceEvidenceTarget,
  type SourceIndexQueryRepository, type SourceIndexScopeAdmission, type SourceSemanticResourceBudget
} from "@do-soul/alaya-protocol";
import { authorizeSourceIndexScope } from "./source-semantic-access.js";
import { RecallEnvelopeFraming } from "./recall-envelope-framing.js";

export type SourceDependencyDeliveryRead = Readonly<{
  exposure: HostDependencyExposure;
  resources: import("@do-soul/alaya-protocol").SourceIndexQueryResources;
  incomplete_occurrences?: true;
  resource_limited?: true;
}>;

type DependencyDeliveryInput = Readonly<{
  target: SourceEvidenceTarget; span: readonly [number, number]; authorizedScopes: readonly string[] | null;
  budget: SourceSemanticResourceBudget;
  byteLimit?: number;
  continuation?: Readonly<{ reference: HostSourceDependency; start_offset: number; source_occurrence_id: string;
    source_span: readonly [number, number] }>;
}>;
type NativeDependencyReader = NonNullable<SourceIndexQueryRepository["readHostDependency"]>;
type ReadyDependencyRead = Extract<ReturnType<NativeDependencyReader>, { status: "ready" }>;
type DependencyVisit = { reference: HostSourceDependency; ancestors: readonly string[] };

/** Prepare literal host prerequisites under the same source authorization and native budget.
 * The encoder still owns exposure: fitting may omit prepared prerequisite bytes. Nothing
 * here changes membership or the independent referring source's availability.
 */
export function readSourceDependencyDelivery(
  repository: Pick<SourceIndexQueryRepository, "readHostDependency">,
  input: DependencyDeliveryInput
): SourceDependencyDeliveryRead {
  return new DependencyDeliveryRead(repository, input).read();
}

/** One operation owns partial exposure and accounting, including work completed
 * before a later native read or resource charge fails. */
class DependencyDeliveryRead {
  private readonly meter: SourceSemanticResourceLedger;
  private nativeBytes = 0;
  private readonly roots: HostDependencyExposure["roots"][number][] = [];
  private readonly prerequisites: HostDependencyExposure["prerequisites"][number][] = [];
  private readonly pending: DependencyVisit[] = [];
  private status: HostDependencyExposure["status"] = "complete";
  private incompleteOccurrences = false;
  private resourceLimited = false;
  private readonly admit: SourceIndexScopeAdmission = (scope, source) => {
    try { authorizeSourceIndexScope(scope, source, this.input.authorizedScopes); return "admitted"; }
    catch { return "denied"; }
  };

  constructor(
    private readonly repository: Pick<SourceIndexQueryRepository, "readHostDependency">,
    private readonly input: DependencyDeliveryInput
  ) {
    this.meter = new SourceSemanticResourceLedger(input.budget);
  }

  read(): SourceDependencyDeliveryRead {
    try {
      if (this.repository.readHostDependency === undefined || this.input.target.root_kind !== "source_record") {
        this.status = "unknown";
        return this.result();
      }
      const own = this.readNative({ root_id: this.input.target.root_id,
        source_version: this.input.target.source_version, content_digest: this.input.target.content_digest }, null);
      if (own.status !== "ready") {
        if (own.status === "resource_limited") this.resourceLimited = true;
        this.status = own.status === "unknown" ? "unknown" : "partial";
        return this.result();
      }
      if (this.captureRoots(own)) this.traversePrerequisites();
    } catch (error) {
      this.status = "partial";
      if (error instanceof SourceSemanticResourceExhausted) this.resourceLimited = true;
      if (this.prerequisites.length < HOST_DEPENDENCY_EXPOSURE_LIMIT) this.prerequisites.push({
        status: error instanceof SourceSemanticResourceExhausted ? "resource_limited" : "invalid" });
    }
    return this.result();
  }

  private result(): SourceDependencyDeliveryRead {
    return {
      exposure: { status: this.status, roots: this.roots, prerequisites: this.prerequisites },
      resources: {
        work: this.meter.spentWork, native_bytes: this.nativeBytes,
        memory_bytes: this.meter.spentBytes, sql_internal_work: "unknown"
      },
      ...(this.incompleteOccurrences ? { incomplete_occurrences: true as const } : {}),
      ...(this.resourceLimited ? { resource_limited: true as const } : {})
    };
  }

  private readNative(reference: Parameters<NativeDependencyReader>[1], id: string | null,
    window?: Parameters<NativeDependencyReader>[5]): ReturnType<NativeDependencyReader> {
    const value = this.repository.readHostDependency!(this.input.target.workspace_id,
      reference, id, this.meter.remaining(), this.admit, window);
    this.nativeBytes += value.resources.native_bytes;
    this.meter.charge(value.resources.work, value.resources.memory_bytes, "host dependency native read");
    return value;
  }

  /** False preserves the partial roots already observed when a continuation
   * occurrence lies outside its previously delivered source interval. */
  private captureRoots(own: ReadyDependencyRead): boolean {
    const [spanStart, spanEnd] = this.input.span;
    const occurrences = own.inventory.occurrences;
    // Include zero-width occurrences inside [spanStart, spanEnd) (e.g. at spanStart)
    // and any preceding zero-width occurrence at spanEnd before the interval's last match.
    const overlapsSpan = (start: number, end: number) => start < end
      ? end > spanStart && start < spanEnd
      : start >= spanStart && start < spanEnd;
    let lastSpanIndex = -1;
    if (this.input.continuation === undefined) {
      for (let i = 0; i < occurrences.length; i++) {
        const [start, end] = occurrences[i]!.utf8_span;
        if (overlapsSpan(start, end)) lastSpanIndex = i;
      }
    }
    for (let i = 0; i < occurrences.length; i++) {
      const occurrence = occurrences[i]!;
      this.meter.charge(1, 0, "host dependency source extent");
      const [start, end] = occurrence.utf8_span;
      if (this.input.continuation !== undefined) {
        if (occurrence.occurrence_id !== this.input.continuation.source_occurrence_id) continue;
        if (start < this.input.continuation.source_span[0] || end > this.input.continuation.source_span[1]) {
          this.status = "partial";
          return false;
        }
      } else if (!overlapsSpan(start, end) && !(start === end && start === spanEnd && i < lastSpanIndex)) continue;
      const dependencies = occurrence.semantic_dependencies;
      this.meter.retain(occurrence, "host dependency source declaration");
      this.roots.push({ occurrence_id: occurrence.occurrence_id, utf8_span: occurrence.utf8_span,
        ...(this.input.continuation === undefined ? {} : { previously_delivered: true as const }),
        ...(dependencies === undefined ? {} : { dependencies }) });
      if (!hostOccurrenceIsMessage(occurrence) || start < this.input.span[0] || end > this.input.span[1]) {
        this.status = "partial";
        this.incompleteOccurrences = true;
      }
      if (dependencies === undefined) {
        this.status = !this.incompleteOccurrences && this.roots.length === 1 && this.prerequisites.length === 0
          ? "unknown" : "partial";
        continue;
      }
      const self = canonicalJson({ source_id: own.source.source_id, root_id: this.input.target.root_id,
        source_version: this.input.target.source_version, content_digest: this.input.target.content_digest,
        occurrence_id: occurrence.occurrence_id });
      for (const reference of dependencies) {
        this.meter.retain(reference, "host dependency traversal reference");
        this.pending.push({ reference, ancestors: [self] });
      }
    }
    return true;
  }

  private traversePrerequisites(): void {
    const visited = new Set<string>();
    let remainingBytes = this.input.byteLimit ?? Number.MAX_SAFE_INTEGER;
    const requested = this.input.continuation === undefined ? undefined : canonicalJson(this.input.continuation.reference);
    let reached = requested === undefined;
    for (let next = 0; next < this.pending.length; next++) {
      if (this.prerequisites.length >= HOST_DEPENDENCY_EXPOSURE_LIMIT || visited.size >= HOST_DEPENDENCY_EXPOSURE_LIMIT) {
        this.status = "partial";
        break;
      }
      const { reference, ancestors } = this.pending[next]!, key = canonicalJson(reference);
      this.meter.charge(key.length + ancestors.length, key.length * 2 + 64, "host dependency traversal");
      if (ancestors.includes(key)) {
        this.prerequisites.push({ reference, status: "cycle" });
        this.status = "partial";
        continue;
      }
      if (visited.has(key)) continue;
      visited.add(key);
      const selected = requested === undefined || key === requested;
      if (selected) reached = true;
      else this.status = "partial";
      const value = this.readNative(reference, reference.occurrence_id, { byte_limit: remainingBytes,
        ...(requested !== undefined && key === requested ? { start_offset: this.input.continuation!.start_offset } : {}),
        metadata_only: !selected });
      if (value.status !== "ready" || value.occurrence === undefined) {
        if (value.status === "resource_limited") this.resourceLimited = true;
        this.prerequisites.push({ ...(value.status === "denied" ? {} : { reference }),
          status: value.status === "ready" || value.status === "unknown" ? "unavailable" : value.status });
        this.status = "partial";
        continue;
      }
      const dependencies = value.occurrence.semantic_dependencies;
      if (selected) {
        const prepared = { reference, status: value.content_complete ? "delivered" as const : "partial" as const,
          utf8_span: value.occurrence.utf8_span, content: value.text ?? "", content_span: value.content_span,
          ...((value.content_span?.[1] ?? 0) < value.occurrence.utf8_span[1]
            ? { next_offset: value.content_span?.[1] ?? value.occurrence.utf8_span[0] } : {}),
          ...(dependencies === undefined ? {} : { dependencies }) };
        this.meter.retain(prepared, "host dependency prepared exposure");
        this.prerequisites.push(prepared);
        remainingBytes -= Buffer.byteLength(value.text ?? "");
        if (!value.content_complete) this.status = "partial";
      }
      if (dependencies === undefined) this.status = "partial";
      for (const child of dependencies ?? []) {
        this.meter.charge(1, 64 + ancestors.length * 8, "host dependency traversal frame");
        this.pending.push({ reference: child, ancestors: [...ancestors, key] });
      }
    }
    if (this.roots.length === 0) this.status = "unknown";
    else if (!this.incompleteOccurrences && this.prerequisites.length === 0
      && this.roots.every(row => row.dependencies === undefined)) this.status = "unknown";
    if (!reached) {
      this.status = "partial";
      if (this.prerequisites.length < HOST_DEPENDENCY_EXPOSURE_LIMIT) this.prerequisites.push({ status: "invalid" });
    }
  }
}

/** Bind prepared dependency bytes to the source interval that survived final encoding.
 * Dependency payload is optional: exhausting its allowance cannot shrink ordinary source.
 */
export function fitSourceDependencyExposure(exposure: HostDependencyExposure, span: readonly [number, number] | undefined,
  byteLimit: number, meter?: SourceSemanticResourceLedger): HostDependencyExposure | undefined {
  const framing = meter === undefined ? undefined : new RecallEnvelopeFraming(meter);
  const fits = (value: HostDependencyExposure): boolean => {
    if (framing === undefined) return Buffer.byteLength(JSON.stringify(value)) <= byteLimit;
    const before = framing.measuredBytes;
    return framing.measure(value) - before <= byteLimit;
  };
  meter?.charge(1 + RecallEnvelopeFraming.workForBytes(exposure.roots.length * 32),
    96 + exposure.roots.length * 8, "recall dependency filtering");
  let fitted: HostDependencyExposure = { ...exposure, roots: exposure.roots.filter(row =>
    row.previously_delivered || span !== undefined && row.utf8_span[0] >= span[0] && row.utf8_span[1] <= span[1]) };
  if (fitted.roots.length !== exposure.roots.length) fitted = { status: "partial", roots: fitted.roots, prerequisites: [] };
  if (fits(fitted)) return fitted;
  meter?.charge(1 + RecallEnvelopeFraming.workForBytes((fitted.roots.length + fitted.prerequisites.length) * 80),
    96 + fitted.roots.length * 64 + fitted.prerequisites.length * 72, "recall dependency address rows");
  fitted = { status: "partial", roots: fitted.roots.map(({ occurrence_id, utf8_span, previously_delivered }) => ({ occurrence_id, utf8_span,
    ...(previously_delivered === undefined ? {} : { previously_delivered }) })),
    prerequisites: fitted.prerequisites.map(({ reference, utf8_span, content_span }) => ({ reference, utf8_span,
      ...(utf8_span === undefined ? {} : { next_offset: content_span?.[0] ?? utf8_span[0] }), status: "omitted" as const })) };
  if (fits(fitted)) return fitted;
  meter?.charge(0, 80, "recall dependency summary");
  const summary: HostDependencyExposure = { status: "partial", roots: [], prerequisites: [] };
  return fits(summary) ? summary : undefined;
}

/** Verifies extended host dependency exposure fits within the delivered span without cyclic or out-of-range refs. */
export function classifyNextExtensionDependencies(
  depRead: SourceDependencyDeliveryRead,
  target: SourceEvidenceTarget,
  contentStart: number,
  intervalStart: number,
  nextEnd: number
): "safe" | "unsafe" | "budget_deferred" {
  if (depRead.incomplete_occurrences === true) return "unsafe";
  const { exposure } = depRead;
  const sameRoot = (ref: { root_id: string; source_version: string; content_digest: string }) =>
    ref.root_id === target.root_id && ref.source_version === target.source_version && ref.content_digest === target.content_digest;
  const badRoot = exposure.roots.some(r => r.dependencies === undefined || r.utf8_span[1] <= r.utf8_span[0]
    || r.utf8_span[0] < intervalStart || r.utf8_span[1] > nextEnd || r.dependencies.some(ref => !sameRoot(ref)));
  const badPrereq = exposure.prerequisites.some(p => p.status !== "resource_limited" && (
    (p.status !== "delivered" && p.status !== "partial") || p.dependencies === undefined || p.reference === undefined
    || !sameRoot(p.reference) || p.utf8_span === undefined || p.utf8_span[0] < contentStart || p.utf8_span[1] > nextEnd
    || p.dependencies.some(ref => !sameRoot(ref))
  ));
  if (badRoot || badPrereq) return "unsafe";
  if (depRead.resource_limited === true || exposure.prerequisites.some(p => p.status === "resource_limited")) {
    return "budget_deferred";
  }
  if (exposure.status === "unknown" || exposure.roots.length === 0
    || exposure.prerequisites.length >= HOST_DEPENDENCY_EXPOSURE_LIMIT
    || !exposure.roots.some(r => r.utf8_span[1] === nextEnd)) {
    return "unsafe";
  }
  const verifyRefs = (refs: readonly NonNullable<typeof exposure.roots[number]["dependencies"]>[number][]): boolean =>
    refs.every(ref => {
      const refKey = canonicalJson(ref);
      const prereq = exposure.prerequisites.find(p => p.reference !== undefined && canonicalJson(p.reference) === refKey);
      const depSpan = prereq?.utf8_span ?? exposure.roots.find(r => r.occurrence_id === ref.occurrence_id)?.utf8_span;
      return depSpan !== undefined && depSpan[0] >= contentStart && depSpan[1] <= nextEnd;
    });
  return exposure.roots.every(r => verifyRefs(r.dependencies!))
    && exposure.prerequisites.every(p => verifyRefs(p.dependencies!)) ? "safe" : "unsafe";
}
