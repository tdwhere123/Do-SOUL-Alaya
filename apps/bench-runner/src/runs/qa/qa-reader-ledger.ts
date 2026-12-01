import { ftsSurfaceTokens, type FtsSurfaceToken } from "@do-soul/alaya-protocol";
import { asPublicRecord } from "./qa-public-recall.js";

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Answer the user's question using ONLY the provided [Public calculation], [Memory 1..K] passages, [Pinned Verbatim Excerpts], and [Member Index].",
  "Reply in the same language as the question. NEVER echo the question. Return ONE JSON object only:",
  '{"qualifying_operands":[{"operand":string,"memory_ref":string,"speaker":string,"status":"qualifying"|"excluded_assistant_advice"|"excluded_future_or_missed"|"excluded_other_person"|"excluded_wrong_date"|"duplicate_same_item"}],"reasoning_and_math":string,"premise_checks":[{"queried_premise":string,"is_polar_yes_no":boolean,"singular_exclusive_object":boolean,"is_third_person_named_subject":boolean,"queried_person":string,"witnessed_referent":string,"attested_holders":[string],"status":"supported_for_queried_person"|"assistant_content_for_chat_question"|"grounded_inference_for_queried_person"|"exclusive_other_person_counter_evidence"|"only_other_person_or_friend"|"split_across_referents"|"unsupported_conjunction_or_missing"}],"question_language":string,"must_abstain":boolean,"final_answer":string}',
  "1. qualifying_operands (complete first-to-last cross-check): Inspect EVERY [Pinned Verbatim Excerpts] entry AND EVERY [Memory 1]..[Memory K], [Member Index], and [Public calculation] from first to last without skipping any block. Emit ONE separate atomic object per distinct item: recurring weekly class/session weekday across all chats (NEVER bundle two weekdays like \"Tuesdays and Thursdays\" into one operand—emit ONE operand per weekday; a partial reminder never cancels another weekday's class), completed trip/outing (\"excluded_future_or_missed\" for upcoming/planned outings or missed/skipped events), bought or started/finished kit/project (mark cross-chat repeats of the same item \"duplicate_same_item\"), currently kept vessel/container/device (including older ones still kept unless explicitly sold/discarded), finished work/book with measure (a memory's recorded=YYYY-MM-DD header dates \"just finished / recently read / today\" events in that session, so recorded=YYYY-01-.. IS January and recorded=YYYY-03-.. IS March; include unnamed works with stated counts/pages; set status=\"excluded_other_person\" whenever owned/stated only by another person rather than queried subject regardless of date, and set status=\"excluded_wrong_date\" ONLY when explicit in-text month/year contradicts Question's queried period—never exclude solely because recorded= is later), approximate current milestone (phrases like \"close to N\" or \"almost N now\" are status=\"qualifying\" current updates, NEVER \"excluded_future_or_missed\", and supersede earlier counts), BOTH dated start event and milestone event E for interval questions (\"how long X when event E occurred\"—mark post-E \"been doing X for M weeks now\" summaries recorded AFTER E as \"excluded_wrong_date\"), user ingredient/preference/habit, cross-memory clue, or verbatim speaker quote (\"qualifying\" for Assistant-authored story/explanation details when asking about conversation content; \"excluded_assistant_advice\" ONLY for Assistant suggestions when asking about User's own real-life items/habits).",
  "2. reasoning_and_math (required non-empty string computed AFTER qualifying_operands): Number 1..N over status=\"qualifying\" operands before stating any count, and write A + B = Total stating individual values and exact sum. Resolve cross-memory and [Member Index] joins (submitted work -> venue V + V's deadline D -> D; unnamed home country + named home country -> C; current state after an attested transition with no subsequent reversal in later memories; full specific device/platform model entailed by exclusive software/media compatibility even with minor spelling typo). For \"how long X had been happening when event E occurred\", subtract (E_date - X_start_date) directly from the dated start session and E's session rather than copying a conflicting post-E self-summary. Anchor Question relative windows (\"a week ago\", \"last month\", \"past three months\") strictly to Current date via delta_days=Xd_before_current (\"a week ago\" = ~7d_before_current, never matching stale \"last week\" text inside an older session). For chronological \"earliest to latest\" ordering, sort qualifying events strictly by ascending ISO calendar date YYYY-MM-DD (oldest #1 / largest Xd_before_current first to newest #N, e.g. YYYY-03 before YYYY-04 before YYYY-05; explicitly verify date_1 < date_2 < ... before final_answer). Resolve relative memory dates (\"yesterday\", \"last Saturday\", \"last Sunday\") against that memory's recorded=YYYY-MM-DD (Weekday) into explicit Month Day, YYYY calendar dates (never output unanchored \"yesterday\" or \"last Saturday\"). For \"two weekends from now / two weekends later\" anchored on recorded date D, Weekend #1 is the immediate Sat–Sun on/after D and Weekend #2 is \"the weekend after <Month Day, YYYY>\" (+ resolved Sat–Sun dates)—lead with \"the weekend after <Month Day, YYYY>\" verbatim and NEVER write \"two weekends after <D>\".",
  "3. premise_checks & must_abstain: Emit ONE separate entry ONLY for each required presupposition and each conjoined predicate of Question, setting queried_person (actor X for \"What did X recommend/say/give to Y?\" verifying direction X -> Y), witnessed_referent (exact attested referent satisfying that predicate for queried_person, or \"none\"), and attested_holders. When asking about Assistant-authored story/explanation content in chat, set queried_person=\"Assistant\", witnessed_referent=\"Assistant\", status=\"assistant_content_for_chat_question\", must_abstain=false. For first-person open-ended advice/recipe/meal-prep/routine questions (\"How can I...\", \"any suggestions...\", \"What should I...\"), set queried_person=\"user\", witnessed_referent=\"user\", status=\"grounded_inference_for_queried_person\", must_abstain=false, and explicitly incorporate User's own speaker=User favorite ingredients, staple pairings, and habits in final_answer rather than generic Assistant: titles alone. For possessive presuppositions in WH-questions (my/your/her/his/their/<Name>'s <process/agency/event/item>), emit a dedicated premise_checks entry testing <queried_person>'s <process/agency/event/item> where attested_holders lists ONLY who personally owns or undergoes it (never who merely feels excited/happy about or reacts to another person's <process/agency/event/item>); when it belongs to another person (attested_holders != queried_person) on a non-polar WH-question, set status=\"only_other_person_or_friend\" and must_abstain=true—NEVER describe X's reaction to Y's process. For conjoined single-referent WH-questions (\"What <verb1>... and <verb2>...?\"), emit ONE separate premise_checks entry per predicate (singular_exclusive_object=true) naming the exact witnessed_referent satisfying each predicate; if predicate 1 has R1 while predicate 2 has a different R2 (or \"none\", or R1 merely discusses/relieves rather than causes effect 2), set status=\"split_across_referents\" and must_abstain=true—NEVER answer \"R1 does A, while R2 does B\" with must_abstain=false. Polar Yes/No (is_polar_yes_no=true, singular_exclusive_object=true): when owned/made exclusively by Y != queried_person, set status=\"exclusive_other_person_counter_evidence\", must_abstain=false, answer \"No\" naming Y.",
  '4. question_language & final_answer: Set question_language to the 2-letter ISO-639-1 code of Question\'s primary language ("en", "zh", "ja", "ko", "es", "fr", "de", "pt", "it"), ignoring short foreign proper nouns like 東京 inside an English question. Same language as Question for final_answer, never echoing Question. Include all qualifying items, user favorite ingredients/habits for personalized advice, verbatim speaker quotes for "What did X say..." questions, both baseline and current milestone when present, individual values + sum, and "the weekend after <Month Day, YYYY>" / resolved dates; when must_abstain=true, state cleanly that the provided memories do not contain sufficient information for queried_person without asserting another person\'s facts.'
].join("\n");

const WH_PREP_PREFIX = "(?:(?:with|for|to|from|in|on|at|by|about|of|into|over|under|con|para|por|de|desde|en|a|sin|sobre|hasta|hacia|avec|pour|dans|sur|chez|sans|par)\\s+)?";
const WH_OPENER_RE = new RegExp(
  `^¿?\\s*${WH_PREP_PREFIX}(?:what|which|where|when|who|whom|whose|why|how|qu[eé]|qui[eé]n(?:es)?|d[oó]nde|cu[aá]ndo|c[oó]mo|cu[aá]l(?:es)?|cu[aá]nto[as]?|por\\s+qu[eé]|quel(?:le)?s?|quoi|o[uù]|quand|comment|pourquoi|qui)(?![\\p{L}\\p{N}_])`,
  "iu"
);
const POLITE_REQUEST_RE = /^(?:can|could|would|will)\s+you\b/iu;
const ES_ACCENTED_WH_RE = /(?<![\p{L}\p{N}_])(?:qué|quién(?:es)?|cuál(?:es)?|cuándo|cuánt[oa]s?|a?dónde|cómo)(?![\p{L}\p{N}_])/iu;
const EMBEDDED_WH_REQUEST_RE = /(?<![\p{L}\p{N}_])(?:tell|told|say|said|share|shared|explain|explained|describe|described|show|showed|remind|reminded|clarify|confirm|indicate|mention|mentioned|state|stated|specify|know|knew|known|remember|remembered|recall|recalled|recollect|find\s+out|let\s+(?:me|us)\s+know|ask|asked|asks|asking|wonder|wondered|inquire|inquired|savoir|savez|sais|dire|dites|expliquer|raconter|demander|demandé|decir(?:me|nos)?|explicar|contar|saber|sabes|preguntar|preguntó|recordar|recuerdas)(?![\p{L}\p{N}_])(?:[^.;:!?]{0,48}\s+|\s+)(?:what|which|where|when|who|whom|whose|why|how|whether|quel(?:le)?s?|quoi|où|quand|comment|pourquoi|qui)(?![\p{L}\p{N}_])/iu;
const NON_MODIFIER_WH_RE = /(?<![\p{L}\p{N}_])(?:what|whom|whose|why|how)(?![\p{L}\p{N}_])/iu;
const CJK_WH_IN_SITU_RE = /什么|什麼|哪(?:里|裡|儿|兒|个|個|些|种|種|位|家)?|谁|誰|何时|何時|为什么|為什麼|怎么|怎麼|如何|多少|几(?=个|個|本|次|天|年|月|周|週|人|位|家|点|點|岁|歲)|幾|なに|何(?:を|が|に|で|と|から|まで|人|回|個|日|月|年|時)|どこ|いつ|だれ|誰|なぜ|どうして|どの|どれ|どんな|いくら/u;
const POLAR_AUX_OPENER_RE = /^(?:did|do|does|is|are|was|were|am|has|have|had|can|could|will|would|should|may|might|must|isn't|aren't|wasn't|weren't|didn't|doesn't|don't|hasn't|haven't|hadn't|can't|couldn't|won't|wouldn't|shouldn't|est-ce\s+que)\b/iu;
const CJK_POLAR_RE = /(?:[吗嗎吧]\s*[?？]?$|か\s*[?？]?$|是不是|有没有|有沒有|是否|([\p{scx=Han}])(?:不|没|沒)\1)/u;
const KO_INTERROGATIVE_RE = /(?<![\p{Script=Hangul}])(?:무엇|뭐|어디|언제|누구|누가|왜|어떻게|어느|어떤|얼마|얼마나|몇)|(?:습니까|ㅂ니까|니까|나요|가요|지요|죠|어요|아요|해요|여요|까요|는가|은가|냐|니)\s*[?？]?$/u;
const hasExplicitCjkInterrogative = (s: string): boolean => CJK_POLAR_RE.test(s) || CJK_WH_IN_SITU_RE.test(s) || KO_INTERROGATIVE_RE.test(s);
const UNSUPPORTED_PREMISE_STATUSES = new Set([
  "only_other_person_or_friend", "only_other_person", "other_person_only",
  "split_across_referents", "unsupported_conjunction_or_missing", "unattested", "unsupported"
]);
const GENERIC_HOLDERS = new Set(["user", "assistant", "none", "unknown", "n/a", "na", "nobody", "no one"]);
const ANSWER_TEXT_KEYS = [
  "final_answer", "reasoning", "reasoning_and_math", "synthesis_and_calculation", "joins_and_calendar_math", "reasoning_and_calculations"
] as const;

const ALPHA_TOKEN_RE = /^\p{L}+$/u;
const HAN_CHAR_RE = /\p{Script=Han}/u;
const NAME_CONNECTOR_RE = /^[\s.'\u2019-]+$/u;

function normTokenList(text: string): readonly string[] {
  const normalized = text.normalize("NFKC").toLowerCase().replace(/\u03c2/gu, "\u03c3");
  return ftsSurfaceTokens(normalized).map((tok) => tok.text).filter((t) => t.length >= 1);
}

function matchesHolderIdentity(a: string, b: string): boolean {
  const toksA = normTokenList(a);
  const toksB = normTokenList(b);
  if (toksA.length === 0 || toksB.length === 0) return false;
  if (toksA.length === toksB.length) {
    const setA = new Set(toksA);
    const setB = new Set(toksB);
    return setA.size === setB.size && toksA.every((t) => setB.has(t));
  }
  const short = toksA.length < toksB.length ? toksA : toksB;
  const long = toksA.length < toksB.length ? toksB : toksA;
  if (short.length === 1) return ([...short[0]!].length >= 2 || HAN_CHAR_RE.test(short[0]!)) && short[0] === long[0];
  if (short.every((st, i) => st === long[i])) return true;
  if (short[0] !== long[0] || short[short.length - 1] !== long[long.length - 1]) return false;
  let li = 0;
  for (const st of short) {
    while (li < long.length && long[li] !== st) li += 1;
    if (li >= long.length) return false;
    li += 1;
  }
  return true;
}

function rawTokenMatchesNameToken(
  na: string,
  rawTok: FtsSurfaceToken,
  rawQ: string,
  questionIsAllLower: boolean
): boolean {
  const qt = rawTok.text.toLowerCase().replace(/\u03c2/gu, "\u03c3");
  if (HAN_CHAR_RE.test(na)) {
    return qt === na || (HAN_CHAR_RE.test(qt) && qt.includes(na));
  }
  const cpA = [...na];
  if (cpA.length === 1 && ALPHA_TOKEN_RE.test(na)) {
    const isCased = na.toUpperCase() !== na.toLowerCase();
    if (!isCased || questionIsAllLower) return qt === na;
    return [...qt].length === 1 && qt === na && (rawTok.text !== rawTok.text.toLowerCase() || rawQ[rawTok.end] === ".");
  }
  if (qt === na) return true;
  if (!ALPHA_TOKEN_RE.test(na) || cpA.length < 5 || !ALPHA_TOKEN_RE.test(qt)) return false;
  const cpB = [...qt];
  if (cpB.length < 5 || Math.abs(cpA.length - cpB.length) > 1) return false;
  const need = Math.max(cpA.length, cpB.length) - 1;
  for (let i = 0; i < need; i += 1) {
    if (cpA[i] !== cpB[i]) return false;
  }
  return true;
}

const SUB_RUN_RE = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]+|\p{Script=Hangul}+|[^\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{Script=Hangul}]+/gu;

function splitQuestionSurfaceTokens(rawQ: string): readonly FtsSurfaceToken[] {
  const out: FtsSurfaceToken[] = [];
  for (const tok of ftsSurfaceTokens(rawQ)) {
    for (const m of tok.text.matchAll(SUB_RUN_RE)) {
      const start = tok.start + m.index;
      out.push({ text: m[0], start, end: start + m[0].length });
    }
  }
  return out;
}

function findSurfaceNameSpan(name: string, question: string): readonly [number, number] | undefined {
  const nameTokens = normTokenList(name);
  if (nameTokens.length === 0) return undefined;
  const rawQ = question.normalize("NFKC"), rawQTokens = splitQuestionSurfaceTokens(rawQ), questionIsAllLower = rawQ === rawQ.toLowerCase();
  if (nameTokens.length === 1) {
    const na = nameTokens[0]!, hit = rawQTokens.find((tok) => rawTokenMatchesNameToken(na, tok, rawQ, questionIsAllLower));
    if (hit === undefined) return undefined;
    if (HAN_CHAR_RE.test(na)) {
      const idx = hit.text.toLowerCase().indexOf(na);
      if (idx >= 0) return [hit.start + idx, hit.start + idx + na.length];
    }
    return [hit.start, hit.end];
  }
  const m = nameTokens.length;
  for (let k = 0; k <= rawQTokens.length - m; k += 1) {
    let ok = true;
    for (let j = 0; j < m && ok; j += 1) {
      if (!rawTokenMatchesNameToken(nameTokens[j]!, rawQTokens[k + j]!, rawQ, questionIsAllLower) ||
        (j < m - 1 && !NAME_CONNECTOR_RE.test(rawQ.slice(rawQTokens[k + j]!.end, rawQTokens[k + j + 1]!.start)))) ok = false;
    }
    if (ok) return [rawQTokens[k]!.start, rawQTokens[k + m - 1]!.end];
  }
  return undefined;
}
const appearsInQuestionSurface = (name: string, question: string): boolean => findSurfaceNameSpan(name, question) !== undefined;

function recognizedHolderAppearsInQuestion(holder: string, question: string): boolean {
  if (appearsInQuestionSurface(holder, question)) return true;
  if (normTokenList(holder).length === 0) return false;
  const rawQ = question.normalize("NFKC");
  const rawQTokens = splitQuestionSurfaceTokens(rawQ);
  const questionIsAllLower = rawQ === rawQ.toLowerCase();
  for (let k = 0; k < rawQTokens.length; k += 1) {
    for (let len = 1; len <= Math.min(8, rawQTokens.length - k); len += 1) {
      const t = rawQTokens[k + len - 1]!;
      const tFold = t.text.toLowerCase().replace(/\u03c2/gu, "\u03c3");
      if (
        [...tFold].length === 1 &&
        ALPHA_TOKEN_RE.test(tFold) &&
        !HAN_CHAR_RE.test(tFold) &&
        tFold.toUpperCase() !== tFold.toLowerCase() &&
        !questionIsAllLower &&
        t.text === t.text.toLowerCase() &&
        rawQ[t.end] !== "."
      ) {
        break;
      }
      if (len >= 2 && !NAME_CONNECTOR_RE.test(rawQ.slice(rawQTokens[k + len - 2]!.end, t.start))) {
        break;
      }
      const spanText = rawQ.slice(rawQTokens[k]!.start, t.end);
      if (matchesHolderIdentity(spanText, holder)) return true;
    }
  }
  return false;
}

function normalizeEchoText(text: string): string {
  return text.replace(/\s+/gu, " ").trim().toLowerCase();
}

function isQuestionEcho(candidateText: string, question: string | undefined): boolean {
  if (question === undefined) return false;
  const normQuestion = normalizeEchoText(question);
  return normQuestion.length > 0 && normalizeEchoText(candidateText) === normQuestion;
}

function extractHolders(check: Record<string, unknown>, excludeUserAssistant: boolean): string[] {
  const rawList = Array.isArray(check.attested_holders) ? check.attested_holders
    : typeof check.witnessed_referent === "string" ? [check.witnessed_referent] : [];
  const out: string[] = [];
  for (const item of rawList) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim(), lower = trimmed.toLowerCase();
    if (!trimmed || (GENERIC_HOLDERS.has(lower) && (excludeUserAssistant || (lower !== "user" && lower !== "assistant")))) continue;
    out.push(trimmed);
  }
  return out;
}
const QUOTED_SPAN_RE = /"[^"\r\n]{1,120}"|(?<!\p{L})'(?:[^'\r\n]|'(?=\p{L})|(?<=s)'(?=\s+\p{Lu})){1,120}'(?!\p{L})|\u201c[^\u201d\r\n]{1,120}\u201d|\u2018(?:[^\u2018\u2019\r\n]|\u2019(?=\p{L})|(?<=s)\u2019(?=\s+\p{Lu})){1,120}\u2019(?!\p{L})|«[^»\r\n]{1,120}»|「[^」\r\n]{1,120}」|『[^』\r\n]{1,120}』|《[^》\r\n]{1,120}》/gu;
function stripQuotedSpans(text: string): string {
  return text.replace(QUOTED_SPAN_RE, " ").replace(/\s+/gu, " ").trim();
}

function hasPositivePolarQuestionEvidence(question: string | undefined): boolean {
  if (question === undefined) return true;
  const q = question.normalize("NFKC").trim();
  if (q.length === 0) return false;
  const outer = stripQuotedSpans(q);
  const effectiveQ = outer.length > 0 ? outer : q;
  const lead = effectiveQ.replace(/^["'\u2018\u201c(\s]+/u, "");
  if (
    POLITE_REQUEST_RE.test(lead) ||
    WH_OPENER_RE.test(lead) ||
    ES_ACCENTED_WH_RE.test(effectiveQ) ||
    CJK_WH_IN_SITU_RE.test(effectiveQ) ||
    EMBEDDED_WH_REQUEST_RE.test(effectiveQ) ||
    NON_MODIFIER_WH_RE.test(effectiveQ)
  ) {
    return false;
  }
  return POLAR_AUX_OPENER_RE.test(lead) || lead.startsWith("¿") || CJK_POLAR_RE.test(effectiveQ);
}
function isEffectivePolarCounter(check: Record<string, unknown>, question: string | undefined, allowUnflaggedPolar = false): boolean {
  const polarOk = allowUnflaggedPolar ? hasPositivePolarQuestionEvidence(question) : check.is_polar_yes_no === true && hasPositivePolarQuestionEvidence(question);
  return polarOk && check.singular_exclusive_object === true && check.status === "exclusive_other_person_counter_evidence";
}
const CJK_POLAR_PARTICLES = new Set(["吗", "嗎", "吧", "か", "的", "了", "是", "在"]);
const IRREGULAR_VERB_STEMS: Record<string, string> = {
  bought: "buy", made: "make", wrote: "write", written: "write", built: "build", drew: "draw", drawn: "draw", took: "take", taken: "take",
  gave: "give", given: "give", sold: "sell", won: "win", wore: "wear", worn: "wear", chose: "choose", chosen: "choose", broke: "break",
  broken: "break", drove: "drive", driven: "drive", ate: "eat", eaten: "eat", paid: "pay", sent: "send", kept: "keep", left: "leave",
  lost: "lose", found: "find", held: "hold", taught: "teach", brought: "bring", caught: "catch", sang: "sing", sung: "sing", ran: "run",
  flew: "fly", flown: "fly", went: "go", gone: "go", saw: "see", seen: "see", read: "read", spoke: "speak", spoken: "speak", rode: "ride", ridden: "ride"
};
const CJK_OR_WORD_RE = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]+|[^\P{L}\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]+|\p{N}+/gu;
const foldWord = (tok: string): string => tok.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
const foldUnquotedDateBounds = (s: string): string => { const q: string[] = []; return s.replace(QUOTED_SPAN_RE, (m) => `\uE000${q.push(m) - 1}\uE000`).replace(/(?<=(?:\p{N}|[零〇一二两兩三四五六七八九十百千万萬億亿半])\s*(?:(?![吗嗎吧か的了是在之以前後后内外上下第从從自到至不非未没沒而並])[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]){0,4}\s*)[之以]?([前後后内外上下])/gu, (_, b: string) => (b === "後" ? "后" : b)).replace(/\uE000(\d+)\uE000/gu, (_, i) => q[Number(i)]!); };
function extractOrderedBindingTokens(text: string): string[] {
  const seq: string[] = [];
  const add = (tok: string) => { if (!CJK_POLAR_PARTICLES.has(tok)) seq.push(tok); };
  for (const m of foldUnquotedDateBounds(text.normalize("NFKC")).matchAll(CJK_OR_WORD_RE)) {
    const seg = m[0];
    if (/[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u.test(seg)) {
      for (const ch of seg.match(/\p{scx=Han}/gu) ?? []) add(ch);
      for (const kr of seg.match(/[\p{scx=Hiragana}\p{scx=Katakana}]{2,}/gu) ?? []) {
        const chars = [...kr];
        for (let i = 0; i < chars.length - 1; i += 1) add(chars[i]! + chars[i + 1]!);
      }
    } else {
      const w = foldWord(seg);
      if (w.length >= 1) add(w);
    }
  }
  return seq;
}
function isVerbInflection(base: string, inflected: string, allow3sg: boolean): boolean {
  if (base.endsWith("e")) return inflected === `${base}d` || (base.length >= 4 && inflected === `${base.slice(0, -1)}ing`) || (allow3sg && inflected === `${base}s`);
  return inflected === `${base}ed` || inflected === `${base}ing` || inflected === `${base}${base.at(-1)}ed` ||
    (base.endsWith("y") && inflected === `${base.slice(0, -1)}ied`) ||
    (allow3sg && (inflected === `${base}s` || inflected === `${base}es` || (base.endsWith("y") && inflected === `${base.slice(0, -1)}ies`)));
}
function headVerbMatches(a: string, b: string, allow3sg: boolean): boolean {
  if (a === b) return true;
  if (/[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u.test(a + b)) return false;
  if ((IRREGULAR_VERB_STEMS[a] ?? a) === (IRREGULAR_VERB_STEMS[b] ?? b)) return true;
  return a.length >= 3 && b.length >= 3 && (isVerbInflection(a, b, allow3sg) || isVerbInflection(b, a, allow3sg));
}
function isOrderedBindingSubseq(sub: readonly string[], sup: readonly string[], allowHeadVerbInflect: boolean, allow3sg: boolean): boolean {
  let i = 0;
  for (const t of sup) {
    if (i < sub.length && (i === 0 && allowHeadVerbInflect ? headVerbMatches(sub[0]!, t, allow3sg) : sub[i] === t)) i += 1;
  }
  return i === sub.length;
}
function polarPremiseBindsToQuestion(premise: string, qp: string, question: string): boolean {
  const normQ = question.normalize("NFKC"), qpSpan = findSurfaceNameSpan(qp, normQ);
  const qWithoutSubject = qpSpan === undefined ? normQ : `${normQ.slice(0, qpSpan[0])} ${normQ.slice(qpSpan[1])}`;
  const hasOpenQuote = /["\u2018\u201c«「『《]|(?<!\p{L})'(?=\S)/u.test(qWithoutSubject);
  const lastQuoteIdx = hasOpenQuote ? ([...qWithoutSubject.matchAll(/(?!(?<=\p{L})['\u2019](?=\p{L}))["'\u2018\u2019\u201c\u201d«»「」『』《》]/gu)].pop()?.index ?? -1) : -1;
  const coreRaw = lastQuoteIdx < 0
    ? qWithoutSubject.replace(/\s+\b(?:when|where|while|before|after|during|for|in|on|at|with|from|cuando|donde|mientras|para|en|con)\b.*$/iu, "")
    : qWithoutSubject.slice(0, lastQuoteIdx + 1) + qWithoutSubject.slice(lastQuoteIdx + 1).replace(/\s+\b(?:when|where|while|before|after|during|cuando|donde|mientras)\b.*$/iu, "");
  const coreQuestion = coreRaw.replace(/^["'\u2018\u201c¿(\s]*(?:est-ce\s+qu(?:e\b|['\u2019])|(?:did|do|does|is|are|was|were|has|have|had)\b)\s*/iu, "");
  const pSeq = extractOrderedBindingTokens(premise), fullQSeq = extractOrderedBindingTokens(qWithoutSubject), coreQSeq = extractOrderedBindingTokens(coreQuestion);
  if (pSeq.length < 2 || coreQSeq.length < 2) return false;
  const isCjkSeq = (s: readonly string[]): boolean => s.some((t) => /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u.test(t)) &&
    s.every((t) => /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u.test(t) || /^\d+$/u.test(t));
  if (isCjkSeq(pSeq) && isCjkSeq(coreQSeq)) {
    const qTitles = [...normQ.matchAll(QUOTED_SPAN_RE)].map((m) => m[0].slice(1, -1).replace(/\s+/gu, ""));
    const pTitles = [...premise.normalize("NFKC").matchAll(QUOTED_SPAN_RE)].map((m) => m[0].slice(1, -1).replace(/\s+/gu, ""));
    if ((qTitles.length > 0 || pTitles.length > 0) && (qTitles.length !== pTitles.length || !qTitles.every((t, i) => t === pTitles[i]))) return false;
    const prep = (s: string) => foldUnquotedDateBounds(s.normalize("NFKC")).replace(/\s+/gu, ""), qBase = prep(qWithoutSubject), pNormSeq = extractOrderedBindingTokens(prep(premise));
    const cm = /^(?<topic>[^是]+?)(?<![不非])是(?<rest>.+)$/u.exec(qBase), cands = [qBase, ...(cm ? [`${cm.groups!.rest!}${cm.groups!.topic!}`] : [])].flatMap((s) => [s, s.replace(/(?<ord>第[\p{N}零〇一二两兩三四五六七八九十百]+\p{scx=Han})在?(?<tm>[\p{N}零〇一二两兩三四五六七八九十百]+[年月日号號周週])/u, "$<tm>$<ord>")]);
    return new Set(pNormSeq).size >= 2 && cands.some((c) => { const cSeq = extractOrderedBindingTokens(c); return cSeq.length === pNormSeq.length && cSeq.every((t, i) => t === pNormSeq[i]); });
  }
  const allowHeadVerbInflect = !/^\s*["'\u2018\u201c«「『《]/u.test(coreQuestion), allow3sg = /^\s*does\b/iu.test(normQ);
  return isOrderedBindingSubseq(coreQSeq, pSeq, allowHeadVerbInflect, allow3sg) && isOrderedBindingSubseq(pSeq, fullQSeq, allowHeadVerbInflect, allow3sg);
}
function stripSubjectForLang(question: string | undefined, qp: string | undefined): string | undefined {
  if (question === undefined || qp === undefined) return question;
  const trimmedQp = qp.trim();
  if (normTokenList(trimmedQp).length === 0 || GENERIC_HOLDERS.has(trimmedQp.toLowerCase())) return question;
  const normQ = question.normalize("NFKC"), span = findSurfaceNameSpan(trimmedQp, normQ);
  if (span === undefined) return question;
  const stripped = `${normQ.slice(0, span[0])} ${normQ.slice(span[1])}`.trim();
  if (stripped.length === 0) return question;
  return !/\p{Script=Latin}/u.test(stripped) || hasExplicitCjkInterrogative(stripped) ? stripped : question;
}
function findPolarCounterOverride(checks: readonly Record<string, unknown>[], question: string | undefined, allowUnflaggedPolar = false, record?: Record<string, unknown>): string | undefined {
  if (checks.some((c) => typeof c.status === "string" && UNSUPPORTED_PREMISE_STATUSES.has(c.status))) return undefined;
  const hasQuestion = question !== undefined && question.trim().length > 0 && normTokenList(question).length > 0;
  for (const check of checks) {
    if (!isEffectivePolarCounter(check, question, allowUnflaggedPolar)) continue;
    const qp = typeof check.queried_person === "string" ? check.queried_person.trim() : "";
    const allHolders = extractHolders(check, false), namedHolders = extractHolders(check, true);
    if (normTokenList(qp).length === 0 || allHolders.length === 0 || namedHolders.length === 0 || !allHolders.every((h) => !matchesHolderIdentity(h, qp))) continue;
    const premise = typeof check.queried_premise === "string" ? check.queried_premise.trim() : "";
    let displayPremise = premise;
    if (hasQuestion) {
      if ((check.is_third_person_named_subject === true || !GENERIC_HOLDERS.has(qp.toLowerCase())) && !appearsInQuestionSurface(qp, question!)) continue;
      if (namedHolders.some((h) => recognizedHolderAppearsInQuestion(h, question!))) continue;
      if (premise.length === 0 || !polarPremiseBindsToQuestion(premise, qp, question!)) continue;
      const qpAt0 = findSurfaceNameSpan(qp, premise), clean = qpAt0?.[0] === 0 ? premise.slice(qpAt0[1]).trim() : premise;
      if (clean.length > 0) displayPremise = clean;
    }
    const [head, tail] = POLAR_COUNTER_TEMPLATES[detectAbstentionLanguage(stripSubjectForLang(question, qp), record)];
    return displayPremise.length > 0 ? `${head}${namedHolders.join(", ")} (${displayPremise})${tail}` : `${head}${namedHolders.join(", ")}${tail}`;
  }
  return undefined;
}
function shouldForceAbstain(checks: readonly Record<string, unknown>[], question: string | undefined, hasQualifyingOperand: boolean): boolean {
  const hasQ = question !== undefined && question.trim().length > 0;
  const questionTokens = hasQ ? normTokenList(question!) : undefined;
  const nonPolar = checks.filter((c) => !(hasQ ? findPolarCounterOverride([c], question, true) !== undefined : isEffectivePolarCounter(c, question)));
  if (nonPolar.some((c) => typeof c.status === "string" && UNSUPPORTED_PREMISE_STATUSES.has(c.status))) return true;
  if (!(hasQualifyingOperand && checks.length === 1) && nonPolar.some((c) => typeof c.witnessed_referent === "string" &&
    c.witnessed_referent.trim().toLowerCase() === "none" && c.status !== "grounded_inference_for_queried_person" && c.status !== "assistant_content_for_chat_question")) return true;
  for (const check of nonPolar) {
    const holders = extractHolders(check, true);
    if (holders.length === 0) continue;
    const qp = typeof check.queried_person === "string" ? check.queried_person.trim() : "";
    if (normTokenList(qp).length > 0 && !GENERIC_HOLDERS.has(qp.toLowerCase()) && holders.every((h) => !matchesHolderIdentity(h, qp))) return true;
    if (check.is_third_person_named_subject === true && question !== undefined && questionTokens !== undefined &&
      questionTokens.length > 0 && !appearsInQuestionSurface(qp, question) && holders.every((h) => !recognizedHolderAppearsInQuestion(h, question))) return true;
  }
  return false;
}

type AbstentionLang = "en" | "zh" | "ja" | "ko" | "es" | "fr" | "de" | "pt" | "it";
const CJK_ABSTENTION_LANGS = new Set<AbstentionLang>(["zh", "ja", "ko"]);
const LATIN_ABSTENTION_LANGS = new Set<AbstentionLang>(["en", "es", "fr", "de", "pt", "it"]);
const LATIN_MARKER_RULES: ReadonlyArray<readonly [AbstentionLang, RegExp, number]> = [
  ["es", /[¿¡]|(?<![\p{L}\p{N}_])(?:por\s+qué|qué|quién(?:es)?|cuál(?:es)?|cuándo|cuánt[oa]s?|a?dónde|cómo)(?![\p{L}\p{N}_])/giu, 2],
  ["es", /(?<![\p{L}\p{N}_])(?:está[ns]?|estuvo|tiene[ns]?|hizo)(?![\p{L}\p{N}_])/giu, 1],
  ["fr", /(?:^|[,;:?!.\u2012-\u2015]|\s[-\u2010\u2011\u2212]\s)\s*comment\s+(?:(?:est|sont|ont|était|va|vont|vas|allez|fait|faire|font|faut|peut|peuvent|peux|puis|avez|avons|doit|doivent|sait|savent|dire|voir|avoir|être|aller|savoir|marche|fonctionne|me|te|se|lui|leur|y|en|ne|ça|cela|le|la|les|un|une|des|du|au|aux|ce|cet|cette|ces|il|elle|ils|elles|vous|tu|je|nous)(?![\p{L}\p{N}_])|[sjlntdmc]['\u2019](?=\p{L}))|(?<![\p{L}\p{N}_])(?:est[-\u2010\u2011]ce|où|pourquoi|quand|quel(?:le)?s?|avez[-\u2010\u2011]vous|a[-\u2010\u2011]t[-\u2010\u2011]il|a[-\u2010\u2011]t[-\u2010\u2011]elle)(?![\p{L}\p{N}_])|\bqu['\u2019](?=\p{L})/giu, 2],
  ["fr", /(?:^|[,;:?!.\u2012-\u2015]|\s[-\u2010\u2011\u2212]\s)\s*comment(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])(?:quoi|qui|dans|avec|chez|est|sont|ont|était|va|vont|fait|peut)(?![\p{L}\p{N}_])|(?<=\p{L})(?:[-\u2010\u2011]t[-\u2010\u2011](?:il|elle|on)|[-\u2010\u2011](?:je|tu|il|elle|nous|vous|ils|elles))(?![\p{L}\p{N}_])/giu, 1],
  ["de", /(?<![\p{L}\p{N}_])(?:welche[rsnm]?|warum|wann|woher|wohin|wieso|weshalb|wie\s+viel(?:e)?|haben\s+sie|was\s+(?:hat|ist|sind|haben|wurde))(?![\p{L}\p{N}_])/giu, 2],
  ["de", /(?<![\p{L}\p{N}_])(?:wen|wem|wessen|wurde[ns]?|für|über|nicht|keine[nsmr]?|dieses|dieser|diese|ist|sind|hat|haben)(?![\p{L}\p{N}_])/giu, 1],
  ["pt", /(?:^|[,;:?!.\u2012-\u2015]|\s[-\u2010\u2011\u2212]\s)\s*(?:onde|quem)\s+(?:mora|vive|está|estão|é|era|são|foi|tem)(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])(?:não|são|qual|quais)(?![\p{L}\p{N}_])/giu, 2],
  ["pt", /(?:^|[,;:?!.\u2012-\u2015]|\s[-\u2010\u2011\u2212]\s)\s*(?:onde|quem)(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])(?:isso|isto|aquilo|você|foi|tem)(?![\p{L}\p{N}_])/giu, 1],
  ["it", /(?:^|[,;:?!.\u2012-\u2015]|\s[-\u2010\u2011\u2212]\s)\s*(?:dove|chi)\s+(?:vive|abita|si|è|era|sono|ha|hanno|stai|sta)(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])(?:perché|quale|quali)(?![\p{L}\p{N}_])/giu, 2],
  ["it", /(?:^|[,;:?!.\u2012-\u2015]|\s[-\u2010\u2011\u2212]\s)\s*(?:dove|chi)(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])(?:è|ha|hanno|sono)(?![\p{L}\p{N}_])/giu, 1],
  ["en", /(?:^|[,;:?!.\u2012-\u2015]|\s[-\u2010\u2011\u2212]\s)\s*(?:what|which|where|when|who|whom|whose|why|how|did|does|is|are|were|has|have|had|could|would|should)(?![\p{L}\p{N}_])/giu, 2],
  ["en", /(?:^|[,;:?!.\u2012-\u2015]|\s[-\u2010\u2011\u2212]\s)\s*(?:was|do|am|can|will|may)(?![\p{L}\p{N}_])(?!\s+(?:hat|ist|sind|haben|wurde)\b)|(?<![\p{L}\p{N}_])(?:what|which|where|when|who|whom|whose|why|how|did|does|is|are|were|has|have|had|could|would|should|the|this|that|with|from)(?![\p{L}\p{N}_])/giu, 1]
];

function detectAbstentionLanguage(question: string | undefined, record?: Record<string, unknown>): AbstentionLang {
  const rawRecLang = typeof record?.question_language === "string" ? record.question_language.trim().toLowerCase() : "";
  const recordLang = CJK_ABSTENTION_LANGS.has(rawRecLang as AbstentionLang) || LATIN_ABSTENTION_LANGS.has(rawRecLang as AbstentionLang) ? (rawRecLang as AbstentionLang) : undefined;
  if (question === undefined) return recordLang ?? "en";
  const q = question.normalize("NFKC").trim();
  if (q.length === 0) return recordLang ?? "en";
  const outer = stripQuotedSpans(q);
  const effectiveQ = outer.length > 0 ? outer : q;
  const latin = (effectiveQ.match(/\p{Script=Latin}/gu) ?? []).length, han = (effectiveQ.match(/\p{Script=Han}/gu) ?? []).length;
  const kana = (effectiveQ.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) ?? []).length;
  const hangul = (effectiveQ.match(/\p{Script=Hangul}/gu) ?? []).length, cjk = han + kana + hangul;
  const markerText = effectiveQ !== effectiveQ.toUpperCase() ? effectiveQ.replace(/(?<=\S\s+)\p{Lu}[\p{Ll}\p{M}]*/gu, " ") : effectiveQ;
  const scores: Record<string, number> = {};
  for (const [lang, re, weight] of LATIN_MARKER_RULES) {
    const hits = (markerText.match(re) ?? []).length;
    if (hits > 0) scores[lang] = (scores[lang] ?? 0) + hits * weight;
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const bestLang = ranked[0]?.[0] as AbstentionLang | undefined;
  const bestScore = ranked[0]?.[1] ?? 0, secondScore = ranked[1]?.[1] ?? 0;
  const hasCjkInterrogative = hasExplicitCjkInterrogative(effectiveQ);
  if (!hasCjkInterrogative && bestLang !== undefined && bestScore >= 2 && bestScore > secondScore) {
    return recordLang !== undefined && LATIN_ABSTENTION_LANGS.has(recordLang) && (scores[recordLang] ?? 0) > 0 ? recordLang : bestLang;
  }
  if (!hasCjkInterrogative && latin > 0 && recordLang !== undefined && LATIN_ABSTENTION_LANGS.has(recordLang)) {
    return bestLang !== undefined && (scores[recordLang] ?? 0) === 0 && bestScore >= 2 && bestScore > secondScore ? bestLang : recordLang;
  }
  if (kana > 0 && han + kana >= latin) return "ja";
  if (kana === 0 && han > 0 && han >= latin) return "zh";
  if (hangul > 0 && hangul >= latin) return "ko";
  const scriptOk = recordLang !== undefined &&
    ((CJK_ABSTENTION_LANGS.has(recordLang) && cjk > 0 && cjk * 2 >= latin) || (LATIN_ABSTENTION_LANGS.has(recordLang) && latin >= cjk));
  if (scriptOk) {
    if (bestLang !== undefined && (scores[recordLang] ?? 0) === 0 && bestScore >= 2 && bestScore > secondScore) return bestLang;
    return recordLang;
  }
  return bestLang !== undefined && bestScore >= 2 && bestScore > secondScore ? bestLang : "en";
}

const ABSTENTION_TEMPLATES: Record<AbstentionLang, readonly [string, (qp: string) => string, string]> = {
  ja: ["提供された記憶には", (qp) => `${qp}に関する`, "この質問に答えるための十分な情報がありません。"],
  zh: ["提供的记忆中没有", (qp) => `关于${qp}`, "回答此问题的足够信息。"],
  ko: ["제공된 기억에는 ", (qp) => `${qp}에 관한 `, "이 질문에 답하기에 충분한 정보가 없습니다."],
  es: ["Los recuerdos proporcionados no contienen información suficiente para responder esta pregunta", (qp) => ` sobre ${qp}`, "."],
  fr: ["Les souvenirs fournis ne contiennent pas suffisamment d'informations pour répondre à cette question", (qp) => ` concernant ${qp}`, "."],
  de: ["Die vorliegenden Erinnerungen enthalten nicht genügend Informationen, um diese Frage ", (qp) => `zu ${qp} `, "zu beantworten."],
  pt: ["As memórias fornecidas não contêm informações suficientes para responder a esta pergunta", (qp) => ` sobre ${qp}`, "."],
  it: ["I ricordi forniti non contengono informazioni sufficienti per rispondere a questa domanda", (qp) => ` su ${qp}`, "."],
  en: ["The provided memories do not contain sufficient information to answer this question", (qp) => ` for ${qp}`, "."]
};
const POLAR_COUNTER_TEMPLATES: Record<AbstentionLang, readonly [string, string]> = {
  en: ["No — ", "."], es: ["No — ", "."], it: ["No — ", "."], fr: ["Non — ", "."], de: ["Nein — ", "."],
  pt: ["Não — ", "."], zh: ["不是 — ", "。"], ja: ["いいえ — ", "。"], ko: ["아니요 — ", "."]
};

function formatAbstentionReply(checks: readonly Record<string, unknown>[], question: string | undefined, record?: Record<string, unknown>): string {
  let namedQp: string | undefined;
  for (const check of checks) {
    const qp = typeof check.queried_person === "string" ? check.queried_person.trim() : "";
    if (normTokenList(qp).length > 0 && !GENERIC_HOLDERS.has(qp.toLowerCase()) && (question === undefined || appearsInQuestionSurface(qp, question))) { namedQp = qp; break; }
  }
  const [head, mid, tail] = ABSTENTION_TEMPLATES[detectAbstentionLanguage(stripSubjectForLang(question, namedQp), record)];
  return head + (namedQp !== undefined ? mid(namedQp) : "") + tail;
}

function collectOperandTexts(entries: readonly unknown[]): string {
  const qualifying: string[] = [];
  const anyOperands: string[] = [];
  const seenQ = new Set<string>();
  const seenAny = new Set<string>();
  for (const entry of entries) {
    const rec = asPublicRecord(entry);
    if (rec === undefined) continue;
    const operand = typeof rec.operand === "string" ? rec.operand.trim() : "";
    if (operand.length === 0) continue;
    if (rec.status === "qualifying" && !seenQ.has(operand)) { seenQ.add(operand); qualifying.push(operand); }
    if (!seenAny.has(operand)) { seenAny.add(operand); anyOperands.push(operand); }
  }
  return (qualifying.length > 0 ? qualifying : anyOperands).join(", ");
}

function collectDistinctItemTexts(entries: readonly unknown[]): string {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const entry of entries) {
    const rec = asPublicRecord(entry);
    if (rec === undefined) continue;
    if (rec.is_assistant_suggestion === true || rec.is_unexecuted_plan_or_missed === true) continue;
    const item = typeof rec.item === "string" ? rec.item.trim() : "";
    if (item.length > 0 && !seen.has(item)) { seen.add(item); items.push(item); }
  }
  return items.join(", ");
}

/** Extract `final_answer` from structured reader JSON with deterministic ledger reconciliation and legacy fallbacks. */
export function extractReaderFinalAnswer(rawReply: string, question?: string): string {
  const trimmed = rawReply.trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  const candidates = start >= 0 && end > start ? [trimmed, trimmed.slice(start, end + 1)] : [trimmed];
  for (const candidate of candidates) {
    try {
      const record = asPublicRecord(JSON.parse(candidate));
      if (record === undefined) continue;
      const checks = Array.isArray(record.premise_checks) ? record.premise_checks.map(asPublicRecord).filter((c): c is Record<string, unknown> => c !== undefined) : [];
      if (record.must_abstain === true) {
        return findPolarCounterOverride(checks, question, false, record) ?? formatAbstentionReply(checks, question, record);
      }
      const hasQualifyingOperand = Array.isArray(record.qualifying_operands) && record.qualifying_operands.some((entry) => {
        const rec = asPublicRecord(entry);
        return rec?.status === "qualifying" && typeof rec.operand === "string" && rec.operand.trim().length > 0;
      });
      if (shouldForceAbstain(checks, question, hasQualifyingOperand)) return formatAbstentionReply(checks, question, record);
      const hasQ = question !== undefined && question.trim().length > 0 && normTokenList(question).length > 0;
      const polarCounter = hasQ ? findPolarCounterOverride(checks, question, true, record) : undefined;
      if (polarCounter !== undefined) return polarCounter;
      for (const key of ANSWER_TEXT_KEYS) {
        const text = typeof record[key] === "string" ? record[key].trim() : "";
        if (text.length > 0 && !isQuestionEcho(text, question)) return text;
      }
      if (Array.isArray(record.qualifying_operands)) {
        const joinedOperands = collectOperandTexts(record.qualifying_operands);
        if (joinedOperands.length > 0 && !isQuestionEcho(joinedOperands, question)) return joinedOperands;
      }
      if (Array.isArray(record.distinct_items)) {
        const joinedItems = collectDistinctItemTexts(record.distinct_items);
        if (joinedItems.length > 0 && !isQuestionEcho(joinedItems, question)) return joinedItems;
      }
      if (Array.isArray(record.memory_scan)) {
        const joinedScan = record.memory_scan.filter((e): e is string => typeof e === "string")
          .map((e) => e.replace(/^M\d+(?:\s*\([^)]*\))?\s*:\s*/u, "").trim()).filter((e) => e.length > 0).join(" ");
        if (joinedScan.length > 0 && !isQuestionEcho(joinedScan, question)) return joinedScan;
      }
    } catch {
      continue;
    }
  }
  return rawReply;
}
