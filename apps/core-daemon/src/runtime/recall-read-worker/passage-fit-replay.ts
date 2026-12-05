import { AlayaError, indexEntryCacheKey, type Continuation } from "@do-soul/alaya-protocol";
import { recallExecutionRetention, type ConditionalFieldRecallRequest } from "@do-soul/alaya-core";
import { runConditionalFieldWorkerRecall, WORKER_STRUCTURAL_DISCOVERY } from "./observer-operations.js";
import { createRecallReadWorkerRuntime } from "./runtime.js";
import { acknowledgeWorkerDelivery } from "./prepared-delivery.js";
import { restorePassageFitRequest, type capturePassageFitRequest } from "./passage-fit-request.js";
import { SourceSemanticObserver } from "./source-semantic-observation.js";
import type { StorageDatabase } from "@do-soul/alaya-storage";

/** A fresh worker recomputes the fit balances, including the pre-fit hydration
 * and retention holds. Only its own continuation capabilities can advance it. */
export function createPassageFitReplay(database: StorageDatabase, workspaceId: string) {
  const runtime = createRecallReadWorkerRuntime(database);
  const executions = new Set<string>();
  let continuation: Continuation | null = null;
  return {
    next(input: ReturnType<typeof capturePassageFitRequest>, hasSuccessor: boolean) {
      const request = restorePassageFitRequest(input);
      if (request.workspace_id !== workspaceId || request.response_view !== "passage" ||
        (request.continuation == null) !== (continuation === null)) {
        throw new AlayaError("CONFLICT", "native passage replay request differs from its page sequence");
      }
      const attempts: ReturnType<Parameters<NonNullable<ConditionalFieldRecallRequest["observe_page_attempt"]>>[0]>[] = [];
      const observer = new SourceSemanticObserver(0, { max_events: 0, max_bytes: 0 });
      const result = database.connection.transaction(() =>
        runConditionalFieldWorkerRecall(runtime, { ...request, continuation }, {
          structural_discovery: WORKER_STRUCTURAL_DISCOVERY,
          observer, observe_page_attempt: capture => { attempts.push(capture()); }
        }))();
      const id = result.preparation_id;
      const execution = id === undefined ? undefined : recallExecutionRetention.executionFor(id);
      if (execution !== undefined) executions.add(execution);
      if (id === undefined || execution === undefined) {
        throw new AlayaError("UNAVAILABLE", "native passage replay preparation unavailable");
      }
      if (hasSuccessor) {
        if (result.index.continuation === null) throw new AlayaError("CONFLICT", "native passage replay ended early");
        acknowledgeWorkerDelivery(runtime, { preparation_id: id, issued_entry_ids: result.index.entries.map(indexEntryCacheKey),
          previews: result.previews, passage_enrichment: result.passage_enrichment ?? {} });
        continuation = result.index.continuation;
      }
      return attempts;
    },
    close() {
      for (const execution of executions) recallExecutionRetention.invalidate(execution, "discarded");
    }
  };
}
