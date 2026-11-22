import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANSWER_SYSTEM_UNIVERSAL,
  aggregateQaVerdicts,
  buildAnswerPrompt,
  judgeIsCorrect,
  scoreQaQuestion,
  type QaQuestionVerdict
} from "../../../runs/qa/qa-harness.js";
import { buildQaAnswerContext } from "../../../runs/qa/qa-answer-context.js";
import type { QaChatFn } from "../../../runs/qa/qa-chat.js";
import {
  QA_ENV_API_KEY,
  QA_ENV_MODEL,
  QA_ENV_PROVIDER_URL,
  QaChatError,
  createGardenChatFn,
  resolveQaChatConfig
} from "../../../runs/qa/qa-chat.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// A fake chat fn that records every (system,user) call and replays scripted
// replies. Zero network, zero cost — the whole point of the --qa unit gate.
function fakeChat(replies: readonly string[]): {
  chat: QaChatFn;
  calls: { system: string; user: string }[];
} {
  const calls: { system: string; user: string }[] = [];
  let i = 0;
  const chat: QaChatFn = async (system, user) => {
    calls.push({ system, user });
    return replies[i++] ?? "";
  };
  return { chat, calls };
}

describe("qa-harness context stitching", () => {
  it("joins delivered top-k content in rank order and caps length", () => {
    const ctx = buildQaAnswerContext([
      { objectId: "a", content: "first fact" },
      { objectId: "b", content: "" },
      { objectId: "c", content: "second fact" }
    ]);
    // empty content is dropped; order preserved; each survivor gets a header.
    expect(ctx).toBe("[Memory 1 | rank=1]\nfirst fact\n\n[Memory 2 | rank=2]\nsecond fact");
  });

  it("caps the stitched context at 60000 chars by default", () => {
    const long = "x".repeat(80_000);
    const ctx = buildQaAnswerContext([{ objectId: "a", content: long }]);
    expect(ctx.length).toBe(60_000);
  });

  it("headers each candidate with recorded date, session, and rank; drops empty", () => {
    const ctx = buildQaAnswerContext([
      {
        objectId: "a",
        content: "visited MoMA",
        eventDate: "2023/01/08 (Sun) 12:49",
        sessionId: "session-3",
        sourceRank: 7
      },
      { objectId: "b", content: "", eventDate: "2023/01/10 (Tue) 09:00" },
      { objectId: "c", content: "no date fact" }
    ]);
    // header carries the present fields; empty content is dropped even with a
    // date; an undated/sessionless candidate still gets a positional rank.
    expect(ctx).toBe(
      "[Memory 1 | recorded=2023/01/08 (Sun) 12:49 | session=session-3 | rank=7]\nvisited MoMA\n\n[Memory 2 | rank=2]\nno date fact"
    );
  });
});

describe("qa-harness judge verdict (one-word yes/no)", () => {
  it("treats yes-only as correct, no or yes+no as wrong", () => {
    expect(judgeIsCorrect("yes")).toBe(true);
    expect(judgeIsCorrect("Yes.")).toBe(true);
    expect(judgeIsCorrect("no")).toBe(false);
    // any no token disqualifies even if yes also appears.
    expect(judgeIsCorrect("yes but actually no")).toBe(false);
  });
});

describe("scoreQaQuestion judge routing", () => {
  it.each(["", "  ", "ungraded"])("preserves invalid evaluator evidence as unknown for %j", async (judgeText) => {
    const { chat } = fakeChat(["Paris", judgeText]);
    const verdict = await scoreQaQuestion({ questionId: "q", questionType: "single-session-user",
      isAbstention: false, question: "Where?", questionDate: "2026-10-28", goldAnswer: "Paris", delivered: [] }, chat);
    expect(verdict.correct).toBeNull();
    expect(verdict.evaluatorValidity).toBe(judgeText.trim().length === 0 ? "empty" : "malformed");
    expect(aggregateQaVerdicts([verdict])).toMatchObject({ qa_total: 1, qa_invalid_judge_count: 1, qa_accuracy: null,
      qa_invalid_judgments: [{ question_id: "q", validity: verdict.evaluatorValidity, raw_verdict: judgeText }] });
  });
  it("sends the judge call to judgeChat when provided, answer to chat", async () => {
    const answer = fakeChat(["Paris"]);
    const judge = fakeChat(["yes"]);
    const verdict = await scoreQaQuestion(
      {
        questionId: "q1",
        questionType: "single-session-user",
        isAbstention: false,
        question: "Where?",
        questionDate: "2023/05/10 (Wed) 09:00",
        goldAnswer: "Paris",
        delivered: [{ objectId: "a", content: "lives in Paris" }]
      },
      answer.chat,
      judge.chat
    );
    // answer chat got exactly the answer call; judge chat got the judge call.
    expect(answer.calls).toHaveLength(1);
    expect(judge.calls).toHaveLength(1);
    expect(judge.calls[0]?.user).toContain("Correct Answer: Paris");
    expect(verdict.correct).toBe(true);
  });
});

describe("scoreQaQuestion (answerable, factual)", () => {
  it("answers over stitched context then judges against gold", async () => {
    const { chat, calls } = fakeChat(["Berlin", "yes"]);
    const verdict = await scoreQaQuestion(
      {
        questionId: "q1",
        questionType: "single-session-user",
        isAbstention: false,
        question: "Where does the user live?",
        questionDate: "2023/05/10 (Wed) 09:00",
        goldAnswer: "Berlin",
        delivered: [
          { objectId: "m1", content: "user: I live in Berlin." },
          { objectId: "m2", content: "filler" }
        ]
      },
      chat
    );
    expect(verdict.correct).toBe(true);
    expect(verdict.isAbstention).toBe(false);
    expect(verdict.questionType).toBe("single-session-user");
    expect(verdict.modelAnswer).toBe("Berlin");
    expect(verdict.judgeVerdict).toBe("yes");
    // 2 calls: answer then judge.
    expect(calls).toHaveLength(2);
    // answer prompt carries the current date (now), stitched content + question.
    expect(calls[0]?.user).toContain("Current date: 2023/05/10");
    expect(calls[0]?.user).toContain("user: I live in Berlin.");
    expect(calls[0]?.user).toContain("Where does the user live?");
    // factual judge template carries the correct answer + model response.
    expect(calls[1]?.user).toContain("Correct Answer: Berlin");
    expect(calls[1]?.user).toContain("Model Response: Berlin");
  });

  it("scores wrong when the judge disagrees", async () => {
    const { chat } = fakeChat(["Paris", "no"]);
    const verdict = await scoreQaQuestion(
      {
        questionId: "q2",
        questionType: "multi-session",
        isAbstention: false,
        question: "Where does the user live?",
        questionDate: "2023/05/10 (Wed) 09:00",
        goldAnswer: "Berlin",
        delivered: [{ objectId: "m1", content: "user: I live in Berlin." }]
      },
      chat
    );
    expect(verdict.correct).toBe(false);
    expect(verdict.judgeVerdict).toBe("no");
  });
});

describe("scoreQaQuestion (preference uses rubric template)", () => {
  it("picks the preference answer prompt and grades against a rubric", async () => {
    const { chat, calls } = fakeChat(["Try Adobe Premiere Pro tutorials.", "yes"]);
    const verdict = await scoreQaQuestion(
      {
        questionId: "p1",
        questionType: "single-session-preference",
        isAbstention: false,
        question: "Recommend some video editing resources.",
        questionDate: "2023/05/10 (Wed) 09:00",
        goldAnswer: "The user would prefer Adobe Premiere Pro resources.",
        delivered: [{ objectId: "m1", content: "user: I edit in Premiere Pro." }]
      },
      chat
    );
    expect(verdict.correct).toBe(true);
    expect(verdict.questionType).toBe("single-session-preference");
    // answer side uses the personalization prompt, not the abstain-friendly one.
    expect(calls[0]?.system).toContain("personalizing");
    // judge side frames gold as a Rubric, not a Correct Answer.
    expect(calls[1]?.user).toContain("Rubric: The user would prefer");
  });

  it("routes LoCoMo aggregation questions through the aggregation answer prompt", async () => {
    const { chat, calls } = fakeChat(["There are 2 projects.", "yes"]);
    const verdict = await scoreQaQuestion(
      {
        questionId: "conv-30:7",
        questionType: "locomo-aggregation",
        isAbstention: false,
        question: "How many projects did I mention?",
        questionDate: "2023/05/10 (Wed) 09:00",
        goldAnswer: "2",
        delivered: [
          { objectId: "m1", content: "user: I fixed the violin project." },
          { objectId: "m2", content: "user: I started a mural project." }
        ]
      },
      chat
    );
    expect(verdict.correct).toBe(true);
    expect(calls[0]?.system).toContain("aggregate across the whole history");
  });
});

describe("scoreQaQuestion (abstention _abs uses the abstention judge)", () => {
  it("is correct when the judge agrees the model abstained", async () => {
    const { chat, calls } = fakeChat(["I don't know.", "yes"]);
    const verdict = await scoreQaQuestion(
      {
        questionId: "topic_abs",
        questionType: "single-session-user",
        isAbstention: true,
        question: "What is the user's PIN?",
        questionDate: "2023/05/10 (Wed) 09:00",
        goldAnswer: "The information provided is not enough.",
        delivered: [{ objectId: "m1", content: "unrelated fact" }]
      },
      chat
    );
    expect(verdict.isAbstention).toBe(true);
    expect(verdict.correct).toBe(true);
    expect(verdict.judgeVerdict).toBe("yes");
    // abstention judge template frames gold as an Explanation.
    expect(calls[1]?.user).toContain("Explanation: The information provided");
    expect(calls).toHaveLength(2);
  });

  it("is wrong when the model confidently fabricates on an _abs question", async () => {
    const { chat, calls } = fakeChat(["Your PIN is 1234.", "no"]);
    const verdict = await scoreQaQuestion(
      {
        questionId: "topic_abs",
        questionType: "single-session-user",
        isAbstention: true,
        question: "What is the user's PIN?",
        questionDate: "2023/05/10 (Wed) 09:00",
        goldAnswer: "The information provided is not enough.",
        delivered: []
      },
      chat
    );
    expect(verdict.isAbstention).toBe(true);
    expect(verdict.correct).toBe(false);
    expect(calls).toHaveLength(2);
  });
});

describe("aggregateQaVerdicts", () => {
  it("aggregates accuracy, the abstention subset, and per-type tallies", () => {
    const verdicts: QaQuestionVerdict[] = [
      { questionId: "q1", questionType: "multi-session", isAbstention: false, correct: true, modelAnswer: "", judgeVerdict: "yes", contextChars: 0 },
      { questionId: "q2", questionType: "multi-session", isAbstention: false, correct: false, modelAnswer: "", judgeVerdict: "no", contextChars: 0 },
      { questionId: "a_abs", questionType: "single-session-user", isAbstention: true, correct: true, modelAnswer: "", judgeVerdict: "yes", contextChars: 0 },
      { questionId: "b_abs", questionType: "single-session-user", isAbstention: true, correct: false, modelAnswer: "", judgeVerdict: "no", contextChars: 0 }
    ].map((verdict) => ({ ...verdict, evaluatorValidity: "valid" as const, contextExposure: [], contextClipped: false }));
    const agg = aggregateQaVerdicts(verdicts);
    expect(agg.qa_total).toBe(4);
    expect(agg.qa_correct).toBe(2);
    expect(agg.qa_accuracy).toBe(0.5);
    expect(agg.qa_abstention_total).toBe(2);
    expect(agg.qa_abstention_correct).toBe(1);
    expect(agg.qa_by_type["multi-session"]).toEqual({ total: 2, correct: 1 });
    expect(agg.qa_by_type["single-session-user"]).toEqual({ total: 2, correct: 1 });
  });

  it("reports zero accuracy for an empty run without dividing by zero", () => {
    const agg = aggregateQaVerdicts([]);
    expect(agg.qa_total).toBe(0);
    expect(agg.qa_accuracy).toBe(0);
    expect(agg.qa_by_type).toEqual({});
  });
});

describe("resolveQaChatConfig (env gating)", () => {
  it("resolves url/key/model from env", () => {
    const config = resolveQaChatConfig({
      [QA_ENV_PROVIDER_URL]: "https://provider.example/v1",
      [QA_ENV_API_KEY]: "sk-test",
      [QA_ENV_MODEL]: "qa-answer-model"
    } as NodeJS.ProcessEnv);
    expect(config.url).toBe("https://provider.example/v1");
    expect(config.apiKey).toBe("sk-test");
    expect(config.model).toBe("qa-answer-model");
  });

  it("requires an explicit QA model", () => {
    expect(() => resolveQaChatConfig({
      [QA_ENV_PROVIDER_URL]: "https://provider.example/v1",
      [QA_ENV_API_KEY]: "sk-test"
    } as NodeJS.ProcessEnv)).toThrow(/ALAYA_QA_MODEL/u);
  });

  it("does not inherit the extraction model", () => {
    const config = resolveQaChatConfig({
      [QA_ENV_PROVIDER_URL]: "https://provider.example/v1",
      [QA_ENV_API_KEY]: "sk-test",
      [QA_ENV_MODEL]: "qa-answer-model",
      OFFICIAL_API_GARDEN_MODEL: "extraction-model"
    } as NodeJS.ProcessEnv);
    expect(config.model).toBe("qa-answer-model");
  });

  it("throws when url or key is missing (fail-loud, no silent degrade)", () => {
    expect(() =>
      resolveQaChatConfig({
        [QA_ENV_API_KEY]: "sk-test",
        [QA_ENV_MODEL]: "qa-answer-model"
      } as NodeJS.ProcessEnv)
    ).toThrow(/PROVIDER_URL/u);
    expect(() =>
      resolveQaChatConfig({
        [QA_ENV_PROVIDER_URL]: "https://provider.example/v1",
        [QA_ENV_MODEL]: "qa-answer-model"
      } as NodeJS.ProcessEnv)
    ).toThrow(/API_KEY/u);
  });

  it("builds a real chat fn without firing any network call at construction", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("unexpected construction fetch");
    });
    try {
      const fn = createGardenChatFn({ url: "https://example.invalid/v1", apiKey: "sk", model: "m" });
      expect(typeof fn).toBe("function");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { fetchSpy.mockRestore(); }
  });
});

describe("createGardenChatFn provider execution", () => {
  it("preserves the five-attempt policy for declared transient statuses", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("busy", { status: 409 }))
      .mockResolvedValueOnce(new Response("busy", { status: 409 }))
      .mockResolvedValueOnce(new Response("busy", { status: 409 }))
      .mockResolvedValueOnce(new Response("busy", { status: 409 }))
      .mockResolvedValueOnce(qaChatResponse("answer"));
    const pending = createGardenChatFn(qaConfig())("system", "user");

    await vi.runAllTimersAsync();

    await expect(pending).resolves.toBe("answer");
    expect(fetchSpy).toHaveBeenCalledTimes(5);
  });

  it("maps exhausted transient transport to QaChatError", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));
    const pending = createGardenChatFn(qaConfig())("system", "user");
    const assertion = expect(pending).rejects.toBeInstanceOf(QaChatError);

    await vi.runAllTimersAsync();

    await assertion;
    expect(fetchSpy).toHaveBeenCalledTimes(5);
  });

  it("keeps nonretryable HTTP failure plain and performs one call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("unauthorized", { status: 401 })
    );
    const error = await createGardenChatFn(qaConfig())("system", "user")
      .then(() => null, (cause: unknown) => cause);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(QaChatError);
    expect((error as Error).message).toBe("garden chat HTTP 401");
    expect(fetchSpy).toHaveBeenCalledOnce();
  });
});

function qaConfig() {
  return { url: "https://provider.example/v1", apiKey: "sk-test", model: "qa-model" };
}

function qaChatResponse(content: string): Response {
  return new Response(JSON.stringify({
    choices: [{ message: { content }, finish_reason: "stop" }]
  }), { headers: { "content-type": "application/json" } });
}

describe("buildAnswerPrompt universal mode", () => {
  it("defaults to legacy_typed and produces byte-identical question-only prompts under universal across questionType/isAbstention", () => {
    const base = {
      questionDate: "2023/08/10",
      context: "[Memory 1 | recorded=2023-05-08T13:56:00.000Z | rank=1]\nCaroline went yesterday.",
      question: "When did Caroline go?"
    };
    const legacyTemp = buildAnswerPrompt({ ...base, questionType: "temporal-reasoning", isAbstention: false });
    const legacyAbs = buildAnswerPrompt({ ...base, questionType: "temporal-reasoning", isAbstention: true });
    expect(legacyTemp.system).not.toBe(legacyAbs.system);
    expect(legacyTemp.system).not.toBe(ANSWER_SYSTEM_UNIVERSAL);

    const variants = [
      buildAnswerPrompt({ ...base, questionType: "temporal-reasoning", isAbstention: false, promptMode: "universal" }),
      buildAnswerPrompt({ ...base, questionType: "single-session-preference", isAbstention: false, promptMode: "universal" }),
      buildAnswerPrompt({ ...base, questionType: "multi-session", isAbstention: true, promptMode: "universal" }),
      buildAnswerPrompt({ ...base, questionType: "knowledge-update", isAbstention: false, promptMode: "universal" })
    ];
    for (const v of variants) {
      expect(v.system).toBe(ANSWER_SYSTEM_UNIVERSAL);
      expect(v.user).toBe(variants[0]!.user);
    }
  });
});
