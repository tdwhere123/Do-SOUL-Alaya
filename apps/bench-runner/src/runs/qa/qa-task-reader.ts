import { QaChatError, type QaChatFn } from "./qa-chat.js";
import { verifyAuthorizedSourceReplay } from "./qa-authoritative-replay.js";
import { answerQaReaderRequest, prepareQaReaderRequest } from "./qa-harness.js";
import { optionalQaStep } from "./qa-host-task-state.js";
import { prepareQaTaskReaderContext } from "./qa-task-evidence-render.js";
import type { QaAttachedTaskEvidence } from "./qa-task-evidence.js";

type ReaderRequest = Parameters<typeof prepareQaReaderRequest>[0];
type Navigation = Pick<ReaderRequest, "delivered" | "bundleDelivery"> &
  NonNullable<Parameters<typeof prepareQaTaskReaderContext>[4]>;

export function createQaTaskReader(input: Readonly<{
  question: string;
  questionDate: string;
  navigation: Navigation;
  chat: QaChatFn;
  upgradeChat: QaChatFn;
  runOpenPointer: Parameters<typeof verifyAuthorizedSourceReplay>[0]["runOpenPointer"];
}>) {
  const { question, questionDate, navigation, chat, upgradeChat, runOpenPointer } = input;
  let reason: "initial" | "licensed_proof_upgrade" | "incumbent_preserved" = "initial";
  let upgradeFailure: "provider_error" | undefined;
  let replayMs = 0;
  const consideredProofs = new Set<string>();

  async function replay(request: ReturnType<typeof prepareQaReaderRequest>) {
    const start = performance.now();
    const { exposures, deliveredTexts } = request.render;
    const contextExposure = [...exposures];
    const authorizedReplay = await verifyAuthorizedSourceReplay({
      exposures, deliveredTexts, runOpenPointer,
      onVerifiedSourceTarget: (index, sourceTarget) => {
        contextExposure[index] = {
          ...contextExposure[index]!, sourceTarget, rootId: sourceTarget.root_id,
          sourceVersion: sourceTarget.source_version, contentDigest: sourceTarget.content_digest
        };
      }
    });
    replayMs += performance.now() - start;
    return { contextExposure, authorizedReplay };
  }

  type SettledReader = Awaited<ReturnType<typeof replay>> & {
    readonly attached?: QaAttachedTaskEvidence;
    readonly answer: Awaited<ReturnType<typeof answerQaReaderRequest>>;
    readonly proofDigest?: string;
    readonly withheldProofReplay?: Awaited<ReturnType<typeof replay>>["authorizedReplay"];
    readonly withheldReason?: string;
    readonly withheldDependencyVerification?: ReturnType<typeof prepareQaTaskReaderContext>["withheldDependencyVerification"];
    readonly deliveredCount: number;
  };
  let incumbent: SettledReader | undefined;

  async function settle(attached?: QaAttachedTaskEvidence) {
    const prepare = (withholdReduction?: "authorized_source_replay_failed") => attached === undefined
      ? undefined : prepareQaTaskReaderContext(attached.contract, attached.receipt, attached.passages, navigation.delivered,
        { ...navigation, withholdReduction });
    const context = prepare();
    const delivered = context ?? navigation;
    const request = prepareQaReaderRequest({ question, questionDate, ...delivered });
    const digest = request.verifiedReductionBlock === undefined ? undefined : context?.licensedProofDigest;
    if (incumbent === undefined) {
      if (digest !== undefined) consideredProofs.add(digest);
      const verified = await replay(request);
      if (request.verifiedReductionBlock !== undefined && verified.authorizedReplay.status !== "verified") {
        const fallback = prepare("authorized_source_replay_failed")!;
        const fallbackRequest = prepareQaReaderRequest({ question, questionDate, ...fallback });
        const fallbackReplay = await replay(fallbackRequest);
        incumbent = { ...fallbackReplay, attached, deliveredCount: fallback.delivered.length,
          answer: await answerQaReaderRequest(fallbackRequest, chat), withheldReason: fallback.withheldReason,
          withheldProofReplay: verified.authorizedReplay };
        return;
      }
      incumbent = { ...verified, attached, deliveredCount: delivered.delivered.length,
        answer: await answerQaReaderRequest(request, chat), proofDigest: digest,
        withheldReason: context?.withheldReason, withheldDependencyVerification: context?.withheldDependencyVerification };
      return;
    }
    reason = "incumbent_preserved";
    if (digest === undefined || consideredProofs.has(digest)) return;
    consideredProofs.add(digest);
    const verified = await replay(request);
    if (verified.authorizedReplay.status !== "verified") return;
    const answer = await optionalQaStep(() => answerQaReaderRequest(request, upgradeChat)).catch((error: unknown) => {
      if (!(error instanceof QaChatError)) throw error;
      upgradeFailure = "provider_error";
      return undefined;
    });
    if (answer === undefined || answer === "budget_exhausted" || answer.modelAnswer.length === 0) return;
    incumbent = { ...verified, attached, deliveredCount: delivered.delivered.length, answer, proofDigest: digest };
    reason = "licensed_proof_upgrade";
  }

  return {
    settle,
    async finish() {
      if (incumbent === undefined) await settle();
      return { ...incumbent!, reason, replayMs, upgradeFailure };
    }
  };
}
