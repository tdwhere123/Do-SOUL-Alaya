import type { CallerTaskEvidenceRequest } from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import { asPublicRecord, recallOffersTaskEvidenceSurface } from "./qa-public-recall.js";
import { admitGroundingProposal, buildCallerTaskEvidence } from "./qa-task-evidence-admission.js";
import {
  extractPublicCatalogs,
  groundingSystemPrompt,
  groundingUserPrompt,
  issuedSpanPromptLines,
  parseGroundingProposal,
  publicDirectorySummary
} from "./qa-task-evidence-catalog.js";

export interface TaskEvidenceGroundingStats {
  readonly issuedSpans: number;
  readonly admittedMentions: number;
  readonly rejectedMentions: number;
  readonly admittedEqualityEdges: number;
  readonly admittedDifferenceEdges: number;
  readonly followupInvoked: boolean;
  readonly followupError?: string;
  readonly parseStatus: "ok" | "unparseable" | "skipped";
}

export interface GroundedTaskEvidenceRecall {
  readonly finalRecall: unknown;
  readonly taskEvidence?: CallerTaskEvidenceRequest;
  readonly groundingStats: TaskEvidenceGroundingStats;
}

export interface GroundedTaskEvidenceRecallInput {
  readonly question: string;
  readonly questionDate?: string;
  readonly initialRecall: unknown;
  readonly chat: QaChatFn;
  readonly runFollowupRecall: (taskEvidence: CallerTaskEvidenceRequest) => Promise<unknown>;
  readonly maxObservationSteps?: number;
  readonly workspaceId?: string;
}

export function shouldRunTaskEvidenceGrounding(input: {
  readonly qaChat?: QaChatFn;
  readonly runFollowupRecall?: GroundedTaskEvidenceRecallInput["runFollowupRecall"];
  readonly initialRecall: unknown;
  readonly disabled?: boolean;
}): boolean {
  if (input.disabled === true || input.qaChat === undefined || input.runFollowupRecall === undefined) {
    return false;
  }
  return recallOffersTaskEvidenceSurface(input.initialRecall);
}

export async function runGroundedTaskEvidenceRecall(
  input: GroundedTaskEvidenceRecallInput
): Promise<GroundedTaskEvidenceRecall> {
  const workspaceId = input.workspaceId ?? publicWorkspaceId(input.initialRecall);
  const catalogs = extractPublicCatalogs(input.initialRecall, workspaceId);
  const directoryLines = publicDirectorySummary(input.initialRecall);
  if (catalogs.catalogs.length === 0 && directoryLines.length === 0) {
    return emptyGrounding(input.initialRecall, "skipped");
  }
  const proposal = parseGroundingProposal(await input.chat(
    groundingSystemPrompt(),
    groundingUserPrompt({
      question: input.question,
      questionDate: input.questionDate,
      spanLines: issuedSpanPromptLines(catalogs.catalogs),
      directoryLines
    })
  ));
  if (proposal === undefined) return emptyGrounding(input.initialRecall, "unparseable");
  const admission = admitGroundingProposal(proposal, catalogs, input.question, input.questionDate);
  const taskEvidence = buildCallerTaskEvidence(admission, input.maxObservationSteps ?? 4);
  const totalSpans = catalogs.catalogs.reduce((sum, cat) => sum + cat.spans.length, 0);
  const stats = groundingStats(totalSpans, admission, taskEvidence !== undefined, "ok");
  if (taskEvidence === undefined) {
    return { finalRecall: input.initialRecall, groundingStats: stats };
  }
  try {
    return {
      finalRecall: await input.runFollowupRecall(taskEvidence),
      taskEvidence,
      groundingStats: stats
    };
  } catch (error) {
    return {
      finalRecall: input.initialRecall,
      taskEvidence,
      groundingStats: {
        ...stats,
        followupInvoked: false,
        followupError: error instanceof Error ? error.message : String(error)
      }
    };
  }
}

function emptyGrounding(
  initialRecall: unknown,
  parseStatus: TaskEvidenceGroundingStats["parseStatus"]
): GroundedTaskEvidenceRecall {
  return {
    finalRecall: initialRecall,
    groundingStats: groundingStats(0, {
      contract: undefined,
      observations: [],
      equality_edges: [],
      difference_edges: [],
      rejectedMentions: 0
    }, false, parseStatus)
  };
}

function groundingStats(
  issuedSpans: number,
  admission: {
    readonly observations: readonly unknown[];
    readonly equality_edges: readonly unknown[];
    readonly difference_edges: readonly unknown[];
    readonly rejectedMentions: number;
    readonly contract?: unknown;
  },
  followupInvoked: boolean,
  parseStatus: TaskEvidenceGroundingStats["parseStatus"]
): TaskEvidenceGroundingStats {
  return {
    issuedSpans,
    admittedMentions: admission.observations.length,
    rejectedMentions: admission.rejectedMentions,
    admittedEqualityEdges: admission.equality_edges.length,
    admittedDifferenceEdges: admission.difference_edges.length,
    followupInvoked,
    parseStatus
  };
}

function publicWorkspaceId(recall: unknown): string | undefined {
  const record = asPublicRecord(recall);
  if (typeof record?.workspace_id === "string" && record.workspace_id.length > 0) {
    return record.workspace_id;
  }
  return undefined;
}
