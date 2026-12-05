import type { QaChatFn } from "./qa-chat.js";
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
  let replayMs = 0;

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
    readonly withheldReason?: string;
    readonly withheldDependencyVerification?: ReturnType<typeof prepareQaTaskReaderContext>["withheldDependencyVerification"];
    readonly deliveredCount: number;
  };
  let incumbent: SettledReader | undefined;

  async function settle(attached?: QaAttachedTaskEvidence) {
    const context = attached === undefined ? undefined : prepareQaTaskReaderContext(
      attached.contract, attached.receipt, attached.passages, navigation.delivered, navigation
    );
    const delivered = context ?? navigation;
    const request = prepareQaReaderRequest({ question, questionDate, ...delivered });
    const digest = request.verifiedReductionBlock === undefined ? undefined : context?.licensedProofDigest;
    const counts = { deliveredCount: delivered.delivered.length };
    if (incumbent === undefined) {
      const answer = await answerQaReaderRequest(request, chat);
      const verified = await replay(request);
      incumbent = { ...verified, ...counts, attached, answer,
        proofDigest: verified.authorizedReplay.status === "verified" ? digest : undefined,
        withheldReason: context?.withheldReason, withheldDependencyVerification: context?.withheldDependencyVerification };
      return;
    }
    reason = "incumbent_preserved";
    if (digest === undefined || digest === incumbent.proofDigest) return;
    const verified = await replay(request);
    if (verified.authorizedReplay.status !== "verified") return;
    const answer = await optionalQaStep(() => answerQaReaderRequest(request, upgradeChat));
    if (answer === "budget_exhausted" || answer.modelAnswer.length === 0) return;
    incumbent = { ...verified, ...counts, attached, answer, proofDigest: digest };
    reason = "licensed_proof_upgrade";
  }

  return {
    settle,
    async finish() {
      if (incumbent === undefined) await settle();
      return { ...incumbent!, reason, replayMs };
    }
  };
}
