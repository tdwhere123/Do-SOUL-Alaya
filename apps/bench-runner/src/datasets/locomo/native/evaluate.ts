import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { AlayaError, SoulMemorySearchResponseWireSchema, sourceDisclosure } from "@do-soul/alaya-protocol";
import { readBenchMcpToolOutput } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { chainIdentity, assertChainSnapshot, SemanticChainConfigSchema, writeChainJson } from "../../../runs/recall-measurement/contract.js";
import { executeOrdinaryRecallEntry } from "../../../runs/recall-measurement/ordinary/ordinary-entry-execution.js";
import type { OrdinaryRecallQueryRow } from "../../../runs/recall-measurement/ordinary/ordinary-entry-contract.js";
import { TEXT_MCP_CONSUMER_CONTRACT, TextMcpCallerCapabilityProfileSchema } from "../../../runs/recall-measurement/text-mcp-consumer/contract.js";
import { buildQaAnswerContext } from "../../../runs/qa/qa-answer-context.js";
import { publishBytesExclusiveDurable } from "../../../runs/extraction/fill/manifest/durable-exclusive-publication.js";
import { canonicalPath, canonicalPathsOverlap } from "../../../runs/fs/opened-contained-path.js";
import { type LocomoQa } from "../dataset.js";
import { buildLocomoQuestionId, isLocomoAbstentionQa, resolveLocomoQaGoldAnswer, resolveLocomoQaQuestionType } from "../runner-utils.js";
import type { NativeLocomoConversation, NativeLocomoDataset } from "./host-session-import.js";
import { readLocomoRoots, readLocomoSnapshotManifest } from "./snapshot.js";
import { aggregateLocomoRetrieval, scoreLocomoRetrieval } from "./retrieval-score.js";

type Snapshot = ReturnType<typeof readLocomoSnapshotManifest>["conversations"][number];

export async function evaluateLocomoSnapshots(dataset: NativeLocomoDataset, input: Readonly<{
  manifestPath: string; out: string; reader: "current" | "end_continuation"; consumerRevision?: string; maxResults?: number;
}>) {
  const manifest = readLocomoSnapshotManifest(resolve(input.manifestPath), dataset);
  const out = resolve(input.out);
  for (const snapshot of manifest.conversations) {
    if (canonicalPathsOverlap(canonicalPath(out), canonicalPath(snapshot.config.snapshot_path))) {
      throw new AlayaError("CONFLICT", "LoCoMo evaluation output overlaps a sealed snapshot");
    }
  }
  mkdirSync(out);
  const rows = [];
  for (const [index, conversation] of dataset.conversations.entries()) {
    rows.push(...await evaluateConversation(conversation, manifest.conversations[index]!, manifest.contract, out,
      input.reader, input.consumerRevision, input.maxResults));
  }
  const scores = rows.map(row => row.score);
  const producerRevisions = [...new Set(manifest.conversations.map(item => item.config.implementation_revision))];
  const summary = { contract: "locomo10-native-retrieval-v1", dataset_sha256: dataset.sha256,
    snapshot_manifest: resolve(input.manifestPath), reader: input.reader,
    ...(input.maxResults === undefined ? {} : { max_results: input.maxResults }),
    ...(input.consumerRevision === undefined ? {} : {
      consumer_revision: input.consumerRevision, producer_revisions: producerRevisions
    }),
    external_model_calls: 0,
    warmup: "one ordinary query per restored conversation before counted queries",
    groups: aggregateLocomoRetrieval(scores),
    track1_qa_inputs: rows.length, track2_descriptors: rows.reduce((n, row) => n + row.track2.length, 0) };
  writeLocomoJsonl(out, "retrieval.jsonl", scores);
  writeLocomoJsonl(out, "track1-qa.jsonl", rows.map(row => row.track1));
  writeLocomoJsonl(out, "track2-questions.jsonl", rows.flatMap(row => row.track2));
  writeChainJson(join(out, "summary.json"), summary);
  return summary;
}

type SnapshotContract = ReturnType<typeof readLocomoSnapshotManifest>["contract"];

function bindEvaluationConfig(config: Snapshot["config"], consumerRevision?: string): Snapshot["config"] {
  if (consumerRevision === undefined) {
    assertChainSnapshot(config);
    return config;
  }
  if (config.consumer_revision !== undefined && config.consumer_revision !== consumerRevision) {
    throw new AlayaError("CONFLICT", "LoCoMo snapshot already binds a different consumer revision");
  }
  const boundConfig = SemanticChainConfigSchema.parse({ ...config, consumer_revision: consumerRevision });
  assertChainSnapshot(boundConfig);
  return boundConfig;
}

async function evaluateConversation(conversation: NativeLocomoConversation, snapshot: Snapshot,
  contract: SnapshotContract, out: string, reader: "current" | "end_continuation",
  consumerRevision?: string, maxResults?: number) {
  const boundConfig = bindEvaluationConfig(snapshot.config, consumerRevision);
  const { roots, relationVectors } = readLocomoRoots(boundConfig.snapshot_path, conversation, contract);
  if (roots.size !== snapshot.host_rounds || relationVectors !== snapshot.relation_vectors) {
    throw new AlayaError("CONFLICT", "LoCoMo snapshot inventory differs from its manifest");
  }
  const questions = conversation.sample.qa.map((qa, index) => questionInput(conversation, qa, index));
  if (questions.length === 0) return [];
  const warmup = { ...questions[0]!.query, query_key: chainIdentity([questions[0]!.query.query_key, "warmup"]) };
  const execution = await executeOrdinaryRecallEntry({ config: boundConfig, root: join(out, conversation.sample.sample_id),
    queries: [warmup, ...questions.map(question => question.query)], reader, measure_first_page_latency: true,
    ...(maxResults === undefined ? {} : { max_results: maxResults }) });
  const [warming, ...measured] = execution.rows;
  if (measured.length !== questions.length || warming?.pages[0]?.observation !== "observed") {
    throw new AlayaError("UNAVAILABLE", `LoCoMo warm-up or execution failed for ${snapshot.sample_id}: ${warming?.reason ?? "missing rows"}`);
  }
  return questions.map((question, index) => {
    const row = measured[index]!;
    if (row.query_key !== question.query.query_key) throw new AlayaError("CONFLICT", "LoCoMo Recall query identity changed");
    const score = { question_id: question.metadata.questionId, sample_id: snapshot.sample_id,
      ...scoreLocomoRetrieval(question.qa, row, roots) };
    return { score, track1: firstPageQaInput(question.metadata, row),
      track2: textMcpQuestionDescriptors(question, boundConfig) };
  });
}

function questionInput({ questionDate, sample }: NativeLocomoConversation, qa: LocomoQa, index: number) {
  const questionId = buildLocomoQuestionId(sample.sample_id, index);
  return { qa, metadata: { questionId, questionType: resolveLocomoQaQuestionType(qa), category: qa.category,
    isAbstention: isLocomoAbstentionQa(qa), question: qa.question, questionDate, goldAnswer: resolveLocomoQaGoldAnswer(qa) },
    query: { query_key: chainIdentity([questionId, qa.question]), original_query: qa.question } };
}

function firstPageQaInput(metadata: ReturnType<typeof questionInput>["metadata"], row: OrdinaryRecallQueryRow) {
  const base = {
    ...metadata,
    question_id: metadata.questionId,
    question_type: metadata.questionType,
    is_abstention: metadata.isAbstention,
    question_date: metadata.questionDate,
    gold_answer: metadata.goldAnswer
  };
  const page = row.pages[0];
  const output = page?.observation === "observed" ? page.output : null;
  if (output === null || page?.public_call === null || page?.public_call === undefined) {
    return { ...base, pageStatus: "unavailable", renderedContext: null, delivered: [], memberIndex: [], member_index: [], disclosureCodec: null };
  }
  const wire = SoulMemorySearchResponseWireSchema.parse(readBenchMcpToolOutput("soul.recall", page.public_call.response));
  const delivered = output.results.map(({ target, content_preview, source_disclosure, source_time }, index) => {
    const time = source_time ?? (source_disclosure === undefined ? undefined : sourceDisclosure(source_disclosure).source_time);
    return { objectId: target.kind === "source_evidence" ? target.root_id : target.object_id,
      content: content_preview, sourceRank: index + 1, ...(time?.kind === "known" ? { sourceTime: time.at } : {}) };
  });
  const memberIndex = output.member_index ?? [];
  const renderedContext = [buildQaAnswerContext(delivered), `Member index:\n${JSON.stringify(memberIndex)}`].join("\n\n");
  return { ...base, pageStatus: "observed", renderedContext, delivered, memberIndex, member_index: memberIndex,
    disclosureCodec: wire.index?.representation?.disclosure_codec ?? null };
}

function textMcpQuestionDescriptors(question: ReturnType<typeof questionInput>, config: Snapshot["config"]) {
  return TextMcpCallerCapabilityProfileSchema.options.map(caller_capability_profile => ({
    contract: TEXT_MCP_CONSUMER_CONTRACT, caller_capability_profile, question_id: question.metadata.questionId,
    question_type: question.metadata.questionType, is_abstention: question.metadata.isAbstention,
    question: question.metadata.question, question_date: question.metadata.questionDate,
    gold_answer: question.metadata.goldAnswer, category: question.metadata.category,
    config, snapshot_path: config.snapshot_path, snapshot_sha256: config.snapshot_sha256, workspace_id: config.workspace_id,
    chain_config: join(dirname(config.snapshot_path), "chain-config.json"), query: question.query,
    host_issued_initial_recall: false,
    recall_dispatch_defaults: { result_kind_view: "source_only", source_observed_at: question.metadata.questionDate }
  }));
}

export function writeLocomoJsonl(out: string, name: string, rows: readonly unknown[]) {
  const bytes = Buffer.from(rows.map(row => JSON.stringify(row) + "\n").join(""));
  publishBytesExclusiveDurable({ destination: join(out, name), bytes,
    ownerIdentity: chainIdentity(rows), temporaryDirectory: out });
}
