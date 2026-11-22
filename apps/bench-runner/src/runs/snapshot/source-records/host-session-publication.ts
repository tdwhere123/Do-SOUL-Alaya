import { join } from "node:path";
import { AlayaError, canonicalJson, type HostScopedReference, type HostSessionCaptureRequest,
  type HostSessionCaptureResponse } from "@do-soul/alaya-protocol";
import type { HostSessionIssuer } from "../../../../../core-daemon/src/garden/host-session/host-session-capture.js";
import { startBenchDaemon, type BenchDaemonHandle } from "../../../harness/daemon.js";
import { currentBenchScope, refuseBenchWorkAfterCancel, trackBenchBody } from "../../../harness/daemon-task.js";
import { checkpointAndCopyBenchDb } from "../freeze/db-copy.js";
import { BENCH_DAEMON_DB_FILENAME } from "../materialize.js";
import type { SourceRecordsImportEffects } from "./import-effects.js";

export type HostSessionPublication = Readonly<{ requests: readonly HostSessionCaptureRequest[]; issuer: HostSessionIssuer }>;

export function hostSessionPublicationContainer(container: HostScopedReference): string {
  return canonicalJson([container.scope, container.id]);
}

/** Finish each accepted window before checkpointing its sources. */
export async function captureHostSessionWindow(capture: () => Promise<HostSessionCaptureResponse>,
  checkCancellation: () => void = () => undefined): Promise<HostSessionCaptureResponse> {
  checkCancellation();
  const first = await capture();
  let result = first, admitted = first.admitted_round_count;
  while ((result.pending_round_count ?? 0) > 0) {
    checkCancellation();
    const previous = result.pending_round_count!;
    result = await capture();
    if ((result.pending_round_count ?? 0) >= previous) {
      throw new AlayaError("UNAVAILABLE", "host session publication made no recovery progress");
    }
    admitted += result.admitted_round_count;
  }
  return { ...first, admitted_round_count: admitted, pending_round_count: result.pending_round_count };
}

export async function captureHostSessionSnapshot(input: Readonly<{
  dataDirRoot: string; snapshotPath: string; recordedAt: string; workspaceId: string; runId: string;
  captures: readonly HostSessionPublication[]; importEffects?: SourceRecordsImportEffects;
  afterCapture?: (daemon: BenchDaemonHandle, failures: ReadonlyMap<string, string>) => Promise<void>;
}>) {
  const { dataDirRoot, snapshotPath, recordedAt, workspaceId, runId } = input;
  const daemon = await startBenchDaemon({ ...input.importEffects, dataDirRoot, workspaceId, runId,
    embeddingMode: "disabled", fieldProjectionAdmissionMode: "explicit_checkpoint", hostSessionReceiptTime: recordedAt });
  const failures = new Map<string, string>();
  try {
    const admit = async () => {
      refuseBenchWorkAfterCancel();
      for (const capture of input.captures) {
        for (const request of capture.requests) {
          const container = hostSessionPublicationContainer(request.container);
          // A failed window may retain pending intents. A later window would leave a gap.
          if (failures.has(container)) continue;
          try {
            await captureHostSessionWindow(() => daemon.captureHostSession(request, capture.issuer), refuseBenchWorkAfterCancel);
          } catch (error) {
            refuseBenchWorkAfterCancel();
            if (error instanceof AlayaError && error.code === "CANCELLED") throw error;
            failures.set(container, error instanceof Error ? error.message.slice(0, 300) : String(error));
          }
          refuseBenchWorkAfterCancel();
        }
      }
      await input.afterCapture?.(daemon, failures);
      await daemon.checkpointFieldProjection();
      refuseBenchWorkAfterCancel();
    };
    const scope = currentBenchScope();
    await (scope === undefined ? admit() : trackBenchBody(scope, admit));
  } finally {
    await daemon.shutdown();
  }
  refuseBenchWorkAfterCancel();
  checkpointAndCopyBenchDb(join(dataDirRoot, BENCH_DAEMON_DB_FILENAME), snapshotPath);
  return failures;
}
