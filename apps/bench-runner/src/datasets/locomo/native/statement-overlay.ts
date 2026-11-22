import { dirname, resolve } from "node:path";
import { z } from "zod";
import { AlayaError, SourceStatementRequestSchema, canonicalJson, hostSessionStatementSessionId } from "@do-soul/alaya-protocol";
import { emitSourceStatementSessionSignals, extractSourceStatementRequest } from "@do-soul/alaya-soul";
import { fieldContractSha256 } from "@do-soul/alaya-core";
import type { StatementSessionRoot } from "@do-soul/alaya-storage";
import type { BenchDaemonHandle } from "../../../harness/daemon.js";
import { refuseBenchWorkAfterCancel } from "../../../harness/daemon-task.js";
import { readBoundedCanonicalUtf8Artifact } from "../../../runs/extraction/cache-audit/bounded-artifact-reader.js";
import type { NativeLocomoDataset, NativeLocomoConversation } from "./host-session-import.js";

const MapLine = z.object({ question_id: z.string().min(1), session_index: z.number().int().nonnegative(),
  cache_file: z.string().min(1) }).strict();
const Cache = z.object({ raw_json: z.string(), source_statement: z.object({
  request: SourceStatementRequestSchema
}) });
const requestKey = (sampleId: string, session: number, chunk: number) => canonicalJson([sampleId, session, chunk]);

export function loadLocomoStatementOverlay(path: string, dataset: NativeLocomoDataset) {
  const expected = new Map(dataset.conversations.flatMap(({ sample, sessions }) => sessions.flatMap(session =>
    session.requests.map(({ source }) => [requestKey(sample.sample_id, session.ordinal - 1, source.chunk_index), source] as const))));
  const index = readBoundedCanonicalUtf8Artifact({ path, maxBytes: 16 * 1024 * 1024, label: "LoCoMo statement map" });
  const entries = new Map<string, string>();
  const digests: string[] = [];
  for (const line of index.split("\n").filter(value => value.trim().length > 0)) {
    const row = MapLine.parse(JSON.parse(line));
    const text = readBoundedCanonicalUtf8Artifact({ path: resolve(dirname(path), row.cache_file),
      maxBytes: 4 * 1024 * 1024, label: "LoCoMo statement cache file" });
    const cache = Cache.parse(JSON.parse(text));
    const request = cache.source_statement.request;
    const key = requestKey(row.question_id, row.session_index, request.chunk_index);
    if (entries.has(key) || canonicalJson(expected.get(key) ?? null) !== canonicalJson(request)) {
      throw new AlayaError("CONFLICT", `LoCoMo statement cache does not bind one planned request: ${key}`);
    }
    entries.set(key, cache.raw_json);
    digests.push(fieldContractSha256(text));
  }
  return { entries, sha256: fieldContractSha256(canonicalJson([fieldContractSha256(index), digests])) };
}
export type LocomoStatementOverlay = ReturnType<typeof loadLocomoStatementOverlay>;

export async function publishLocomoStatements(input: Readonly<{
  conversation: NativeLocomoConversation; daemon: BenchDaemonHandle; overlay: LocomoStatementOverlay | undefined;
  roots: ReadonlyMap<string, StatementSessionRoot>;
}>) {
  const { conversation, daemon, overlay, roots } = input;
  const report = { status: overlay === undefined ? "not_requested" as const : "mapped" as const,
    map_sha256: overlay?.sha256 ?? null, requests: 0, matched: 0, incomplete: 0, statements: 0 };
  if (overlay === undefined) return report;
  for (const session of conversation.sessions) {
    for (const { source } of session.requests) {
      report.requests++;
      const rawJson = overlay.entries.get(requestKey(conversation.sample.sample_id, session.ordinal - 1, source.chunk_index));
      if (rawJson === undefined) continue;
      report.matched++;
      const session_id = hostSessionStatementSessionId(session.containerKey);
      const request = { ...source, session_id };
      const { receipt } = await extractSourceStatementRequest({ request, transport: async () => ({ rawJson }) });
      if (receipt.status !== "complete") report.incomplete++;
      // The snapshot reader already matched each retained body and occurrence to its pinned capture input.
      const scope = [...request.context, ...request.messages].map(message => {
        const root = roots.get(message.message_id);
        if (root === undefined) throw new AlayaError("CONFLICT", "LoCoMo statement target has no captured round");
        return { message, root, utf8_span: root.occurrences[0]!.utf8_span };
      });
      let ordinal = 0;
      const signals = emitSourceStatementSessionSignals({ receipt, requests: [request],
        located: scope, workspaceId: conversation.workspaceId, runId: conversation.workspaceId, surfaceId: null,
        createdAt: conversation.questionDate, sourceObservation: null, generateSignalId: () => `locomo_statement_${
          fieldContractSha256(canonicalJson([conversation.workspaceId, session_id, request.chunk_index, ordinal++]))}` });
      for (const signal of signals) {
        refuseBenchWorkAfterCancel();
        const result = await daemon.runtime.services.signalService.receiveSignal(signal);
        if (result.materialization?.success !== true) {
          throw new AlayaError("UNAVAILABLE", "LoCoMo statement could not materialize through Garden");
        }
        report.statements++;
      }
    }
  }
  return report;
}
