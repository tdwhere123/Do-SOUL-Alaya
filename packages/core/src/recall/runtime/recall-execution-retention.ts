import { CoreError } from "../../shared/errors.js";

export const RECALL_RETENTION_TTL_MS = 5 * 60_000;
const MAX_UNATTACHED_CAPABILITIES = 16_384;
type Retained = Readonly<{ execution: string; workspace: string; bytes: number;
  handles: readonly string[]; capabilities?: Readonly<Record<string, string>>;
  value: unknown; deadline?: number }>;
export type RecallRetentionRemoval = Readonly<{ handles: readonly string[];
  reason: "expired" | "discarded" | "invalidated" | "evicted" }>;

/** Process-local execution leases. A record that does not fit evicts whole
 * least-recently-used other executions of its workspace; it is refused only when
 * evicting all of them would still not make room. Shared immutable nodes are
 * conservatively charged per retained root. Continuation capabilities are owned
 * directly by retained records so their lifetime matches retention exactly. */
export class RecallExecutionRetention {
  private readonly records = new Map<string, Retained>();
  private readonly keysByExecution = new Map<string, Set<string>>();
  private readonly capabilitiesById = new Map<string, Map<string, string>>();
  private readonly unattachedCapabilities = new Map<string, string>();
  private readonly deadlines = new Map<string, number>();
  private readonly touched = new Map<string, number>();
  private clock = 0;
  private readonly listeners = new Set<(event: RecallRetentionRemoval) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private bytes = 0;
  private transactionEvents: RecallRetentionRemoval[] | undefined;

  constructor(private readonly capacity = 128 * 1024 * 1024,
    private readonly workspaceCapacity = 64 * 1024 * 1024,
    private readonly ttl = RECALL_RETENTION_TTL_MS) {}

  get<T>(key: string): T | undefined {
    this.sweep();
    const row = this.records.get(key);
    if (row !== undefined) this.touch(row.execution);
    return row?.value as T | undefined;
  }
  valuesForExecution<T>(execution: string, prefix: string): T[] {
    const deadline = this.deadlines.get(execution);
    if (deadline !== undefined && deadline <= Date.now()) this.invalidate(execution, "expired");
    const values: T[] = [];
    for (const key of this.keysByExecution.get(execution) ?? []) {
      if (key.startsWith(prefix)) values.push(this.records.get(key)!.value as T);
    }
    return values;
  }
  executionFor(handle: string): string | undefined {
    this.sweep();
    for (const row of this.records.values()) if (row.handles.includes(handle)) return row.execution;
    return undefined;
  }
  workspaceFor(execution: string): string {
    const key = this.keysByExecution.get(execution)?.values().next().value;
    return key === undefined ? "" : this.records.get(key)!.workspace;
  }
  /** Stage a newly sealed capability before its owning record is retained.
   * Once retained via `set`, ownership moves exclusively to the retained record. */
  stageCapability(continuationId: string, capability: string): void {
    this.sweep();
    if (!this.unattachedCapabilities.has(continuationId)
      && this.unattachedCapabilities.size >= MAX_UNATTACHED_CAPABILITIES) {
      const oldest = this.unattachedCapabilities.keys().next().value;
      if (oldest !== undefined) this.unattachedCapabilities.delete(oldest);
    }
    this.unattachedCapabilities.set(continuationId, capability);
  }
  discardStagedCapability(continuationId: string): void {
    this.unattachedCapabilities.delete(continuationId);
  }
  capabilityFor(continuationId: string): string | undefined {
    this.sweep();
    const retained = this.capabilitiesById.get(continuationId);
    if (retained !== undefined && retained.size > 0) {
      return retained.values().next().value;
    }
    return this.unattachedCapabilities.get(continuationId);
  }
  transaction<T>(work: () => T): T {
    this.sweep();
    if (this.transactionEvents !== undefined) return work();
    const records = new Map(this.records);
    const capabilitiesById = new Map(
      [...this.capabilitiesById].map(([id, byKey]) => [id, new Map(byKey)] as const)
    );
    const unattached = new Map(this.unattachedCapabilities);
    const deadlines = new Map(this.deadlines);
    const touched = new Map(this.touched);
    const bytes = this.bytes;
    this.transactionEvents = [];
    let result: T;
    let events: RecallRetentionRemoval[];
    try {
      result = work();
      events = this.transactionEvents;
    } catch (error) {
      this.records.clear();
      this.keysByExecution.clear();
      for (const [key, row] of records) {
        this.records.set(key, row);
        this.indexKey(row.execution, key);
      }
      this.capabilitiesById.clear();
      for (const [id, byKey] of capabilitiesById) this.capabilitiesById.set(id, byKey);
      this.unattachedCapabilities.clear();
      for (const [id, cap] of unattached) this.unattachedCapabilities.set(id, cap);
      this.deadlines.clear();
      for (const [key, deadline] of deadlines) this.deadlines.set(key, deadline);
      this.touched.clear();
      for (const [key, tick] of touched) this.touched.set(key, tick);
      this.bytes = bytes;
      throw error;
    } finally { this.transactionEvents = undefined; this.schedule(); }
    // Publication follows the committed state; observer failure cannot roll it back.
    for (const event of events) this.notify(event);
    return result;
  }
  set(key: string, row: Retained): void {
    this.sweep();
    const bytes = charge(key, row.bytes, row.handles, row.capabilities);
    const victims = Number.isFinite(row.bytes) && row.bytes >= 0 ? this.victimsFor(key, row, bytes) : undefined;
    if (victims === undefined) {
      throw new CoreError("CONFLICT", "Recall execution retention capacity exhausted", {
        details: { outcome: "resource_exhausted", resource: "execution_retention", required_bytes: bytes,
          retained_bytes: this.bytes, capacity_bytes: this.capacity, workspace_capacity_bytes: this.workspaceCapacity }
      });
    }
    for (const execution of victims) this.invalidate(execution, "evicted");
    const previous = this.records.get(key);
    if (previous !== undefined && previous.execution !== row.execution) this.dropKey(previous.execution, key);
    if (previous !== undefined) this.dropCapabilities(key, previous.capabilities);
    this.records.set(key, { ...row, bytes });
    this.indexKey(row.execution, key);
    this.indexCapabilities(key, row.capabilities);
    this.touch(row.execution);
    this.bytes += bytes - (previous?.bytes ?? 0);
    this.deadlines.set(row.execution, Math.min(this.deadlines.get(row.execution) ?? Date.now() + this.ttl,
      row.deadline ?? Number.POSITIVE_INFINITY));
    this.schedule();
  }
  delete(key: string, reason: RecallRetentionRemoval["reason"] = "discarded"): void {
    const row = this.records.get(key);
    if (row === undefined) return;
    this.records.delete(key);
    this.bytes -= row.bytes;
    this.dropKey(row.execution, key);
    this.dropCapabilities(key, row.capabilities);
    const remaining = [...this.records.values()];
    const handles = row.handles.filter(handle => !remaining.some(value => value.handles.includes(handle)));
    if (handles.length > 0) {
      const event = { handles, reason };
      if (this.transactionEvents !== undefined) this.transactionEvents.push(event);
      else this.notify(event);
    }
    this.schedule();
  }
  /** Lowers a record's charge once part of what it held is released; never refuses. */
  reduce(key: string, bytes: number): void {
    const row = this.records.get(key);
    if (row === undefined || !Number.isFinite(bytes) || bytes < 0) return;
    const charged = charge(key, bytes, row.handles, row.capabilities);
    if (charged >= row.bytes) return;
    this.records.set(key, { ...row, bytes: charged });
    this.bytes -= row.bytes - charged;
  }
  invalidate(execution: string, reason: RecallRetentionRemoval["reason"] = "invalidated"): void {
    for (const key of this.keysByExecution.get(execution) ?? []) this.delete(key, reason);
  }
  subscribe(listener: (event: RecallRetentionRemoval) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  snapshot(): Readonly<{ entries: number; executions: number; retained_bytes: number }> {
    this.sweep();
    return { entries: this.records.size, executions: this.deadlines.size, retained_bytes: this.bytes };
  }
  private touch(execution: string): void { this.touched.set(execution, ++this.clock); }
  private indexKey(execution: string, key: string): void {
    const keys = this.keysByExecution.get(execution);
    if (keys === undefined) this.keysByExecution.set(execution, new Set([key]));
    else keys.add(key);
  }
  private dropKey(execution: string, key: string): void {
    const keys = this.keysByExecution.get(execution)!;
    keys.delete(key);
    if (keys.size > 0) return;
    this.keysByExecution.delete(execution);
    this.deadlines.delete(execution);
    this.touched.delete(execution);
  }
  private indexCapabilities(key: string, capabilities: Readonly<Record<string, string>> | undefined): void {
    if (capabilities === undefined) return;
    for (const [id, capability] of Object.entries(capabilities)) {
      this.unattachedCapabilities.delete(id);
      let byKey = this.capabilitiesById.get(id);
      if (byKey === undefined) {
        byKey = new Map();
        this.capabilitiesById.set(id, byKey);
      }
      byKey.set(key, capability);
    }
  }
  private dropCapabilities(key: string, capabilities: Readonly<Record<string, string>> | undefined): void {
    if (capabilities === undefined) return;
    for (const id of Object.keys(capabilities)) {
      const byKey = this.capabilitiesById.get(id);
      if (byKey === undefined) continue;
      byKey.delete(key);
      if (byKey.size === 0) this.capabilitiesById.delete(id);
    }
  }
  /** Least-recently-used other executions of the same workspace whose removal makes `bytes` fit, or undefined
   * if none can. Another workspace's leases are never evicted to make room. */
  private victimsFor(key: string, row: Retained, bytes: number): readonly string[] | undefined {
    let total = this.bytes - (this.records.get(key)?.bytes ?? 0) + bytes;
    let workspace = bytes;
    const owned = new Map<string, number>();
    for (const [id, retained] of this.records) {
      if (id === key || retained.workspace !== row.workspace) continue;
      workspace += retained.bytes;
      if (retained.execution !== row.execution) owned.set(retained.execution, (owned.get(retained.execution) ?? 0) + retained.bytes);
    }
    const victims: string[] = [];
    const order = [...owned.keys()].sort((a, b) => (this.touched.get(a) ?? 0) - (this.touched.get(b) ?? 0));
    for (const execution of order) {
      if (total <= this.capacity && workspace <= this.workspaceCapacity) break;
      victims.push(execution);
      total -= owned.get(execution)!;
      workspace -= owned.get(execution)!;
    }
    return total <= this.capacity && workspace <= this.workspaceCapacity ? victims : undefined;
  }
  private sweep(): void {
    for (const [execution, deadline] of this.deadlines) {
      if (deadline <= Date.now()) this.invalidate(execution, "expired");
    }
  }
  private notify(event: RecallRetentionRemoval): void {
    for (const listener of this.listeners) {
      try { listener(event); }
      catch (error) { process.emitWarning(`Recall retention notification failed: ${String(error)}`); }
    }
  }
  private schedule(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.deadlines.size === 0) return;
    let deadline = Number.POSITIVE_INFINITY;
    for (const value of this.deadlines.values()) deadline = Math.min(deadline, value);
    this.timer = setTimeout(() => { this.timer = undefined; this.sweep(); this.schedule(); },
      Math.max(1, deadline - Date.now()));
    this.timer.unref?.();
  }
}

function charge(
  key: string,
  bytes: number,
  handles: readonly string[],
  capabilities?: Readonly<Record<string, string>>
): number {
  const capBytes = capabilities === undefined
    ? 0
    : Object.entries(capabilities).reduce((sum, [id, cap]) => sum + 64 + id.length * 2 + cap.length * 2, 0);
  return Math.ceil(bytes) + 256 + key.length * 2 + capBytes
    + handles.reduce((sum, id) => sum + 64 + id.length * 2, 0);
}

/** Conservative JS retention quote, including Maps/Sets and UTF-16 strings.
 * Cycles/shared nodes within one root are counted once; independent roots pay
 * separately. Stop at the process limit rather than traversing an oversized graph. */
export function recallRetentionBytes(root: unknown): number {
  const seen = new Set<object>();
  const pending: unknown[] = [root];
  let bytes = 0;
  while (pending.length > 0 && bytes <= 128 * 1024 * 1024) {
    const value = pending.pop();
    if (typeof value === "string") { bytes += 32 + value.length * 2; continue; }
    if (value === null || typeof value !== "object") { bytes += 16; continue; }
    if (seen.has(value)) continue;
    seen.add(value);
    bytes += 128;
    if (ArrayBuffer.isView(value)) { pending.push(value.buffer); continue; }
    if (value instanceof ArrayBuffer) { bytes += value.byteLength; continue; }
    if (value instanceof Map) {
      bytes += value.size * 64;
      for (const [key, item] of value) pending.push(key, item);
    } else if (value instanceof Set) {
      bytes += value.size * 48;
      for (const item of value) pending.push(item);
    } else {
      for (const [key, item] of Object.entries(value)) { bytes += 32 + key.length * 2; pending.push(item); }
    }
  }
  return bytes;
}

export const recallExecutionRetention = new RecallExecutionRetention();
