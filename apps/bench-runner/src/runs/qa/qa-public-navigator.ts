import {
  CallerObservationProposalSchema,
  CallerQueryCoordinatesSchema,
  CallerTaskEvidenceRequestSchema,
  SourceOpenTargetSchema,
  ftsSurfaceTokens,
  type CallerObservationProposal,
  type CallerQueryCoordinates,
  type CallerTaskEvidenceRequest,
  type ObservationIdentitySort,
  type SourceOpenTarget,
  type TaskObjective
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import { convergeQaCandidates } from "./qa-chunked-reader.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import { acquirePublicQaPassages, type OpenedSlotCoverage, type PublicQaAcquisitionResult, type PublicQaAcquisitionStats } from "./qa-public-acquisition.js";
import { asPublicRecord, collectDirectoryRows, collectPublicRecallRows, publicRecallContentText } from "./qa-public-recall.js";
import { formatIsoWithUtcWeekday, packDeliveredPassagesForReader } from "./qa-session-passage-pack.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const ENTITY_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/u;
const TOP_TIER_ANCHOR_PASSAGES = 8;
const MAX_DISTILLED_UNION_PASSAGES = 24;
const MAX_DISTILLED_UNION_CHARS = 34_000;
const MAX_TASK_EVIDENCE_OBSERVATION_STEPS = 4;
const MAX_BRIDGE_QUERIES = 3;
const MAX_DIRECTORY_LABELS = 4;
const MAX_SPAN_MENU = 24;
const MAX_OPEN_POINTER_TOTAL = 14;
const PREFER_ZERO_START_UNDER_BYTES = 18_432;
const CORPUS_DATE_SLACK_MS = 14 * 86_400_000;
const COORDINATE_PLANNER_SYSTEM = [
  "Plan bounded public memory navigation for Question given Current date, Initial snippets, and Directory lines.",
  "Return ONE JSON object only with this exact schema:",
  '{"question_time_intervals":[],"evidence_conditions":[{"statement":string,"speaker":"user"|"assistant","anchors":[string]}],"bridge_queries":[string],"directory_labels":[string],"objective_kind":"open_qa"|"exact_count"|"enumerate"|"latest","identity_sort":"entity"|"event_instance"|"weekday_slot"|"activity_slot"}',
  "1. question_time_intervals: DEFAULT TO []. Emit [{\"start\":\"YYYY-MM-DD\",\"end\":\"YYYY-MM-DD\"}] ONLY when Question restricts a recent relative conversation window anchored to Current date (e.g. past N days/weeks/months, last week/month; widen by +-3 days). NEVER emit intervals for open-ended 'When/Where/How many...' questions or historical years/months recounted in later conversations.",
  "2. bridge_queries (0..3 concise search queries, <=10 words each): Use singular base nouns and natural conversational verbs—NEVER meta-words ('list', 'count', 'order', 'how many') or calendar month names that live in timestamps. (a) If an initial snippet links Question to an unnamed or indirect referent (e.g. unnamed origin, place, organization, title, or person), query `<subject> <intermediate referent>` to retrieve the second hop. (b) If Question counts, sums, orders, or lists instances of a category across sessions, emit 1-3 complementary queries using singular category nouns, concrete subtypes, and completion/schedule phrasing.",
  "3. directory_labels (0..4 labels like R25 or R06): Select Directory labels not yet in pool, or Initial snippet labels whose adjacent turns in the same session likely contain the missing detail.",
  "4. evidence_conditions (0..2 items): Expected atomic statement(s) with speaker ('user' or 'assistant') and 1..4 short anchor words."
].join("\n");
const PROPOSAL_GROUNDING_SYSTEM = [
  "Select candidate span handles [C01..Ck] that mention candidate instances, facts, schedule slots, quantities, updates, or holder attributions relevant to Question.",
  "Return ONE JSON object only:",
  '{"observations":[{"ref":"C01","subject_match":"true"|"false"|"unknown","category_match":"true"|"false"|"unknown","realization_state":"realized_current"|"realized_historical"|"planned_or_hypothetical"|"unknown","entity_slug":string}]}',
  "Include only refs present in Candidate spans (up to 12). Set subject_match='false' when the statement belongs only to another person/speaker, and realization_state='planned_or_hypothetical' for unexecuted plans. Keep entity_slug lowercase alphanumeric (e.g. item_a) when distinct identity is clear, else empty string."
].join("\n");

export interface NavigationPlan {
  readonly status: "ok" | "fallback";
  readonly queryCoordinates?: CallerQueryCoordinates;
  readonly bridgeQueries: readonly string[];
  readonly directoryLabels: readonly string[];
  readonly objective: TaskObjective;
  readonly identitySort?: ObservationIdentitySort;
}

export interface PublicQaNavigationStats extends PublicQaAcquisitionStats {
  readonly plannerStatus: "ok" | "fallback";
  readonly bridgeRecallCalls: number;
  readonly issuedSpansOffered: number;
  readonly admittedProposalsSent: number;
  readonly proposalStatus: "ok" | "empty" | "fallback";
}

export interface PublicQaNavigationResult {
  readonly initialRecall: unknown;
  readonly bridgeResponses: readonly unknown[];
  readonly pointerResponses: readonly unknown[];
  readonly finalRecall: unknown;
  readonly taskEvidence: CallerTaskEvidenceRequest;
  readonly distilledPassages: readonly QaDeliveredCandidate[];
  readonly pinnedExcerpts: readonly string[];
  readonly mapInvoked: boolean;
  readonly stats: PublicQaNavigationStats;
}

export interface RunPublicQaNavigationInput {
  readonly question: string;
  readonly questionDate: string;
  readonly isoClock?: string;
  readonly workspaceId?: string;
  readonly chat: QaChatFn;
  readonly runRecall: (args: Record<string, unknown>) => Promise<unknown>;
  readonly runOpenPointer: (args: Record<string, unknown>) => Promise<unknown>;
}

function parseJsonLenient(raw: string): Record<string, unknown> | undefined {
  const trimmed = raw.trim();
  const start = trimmed.indexOf("{"), end = trimmed.lastIndexOf("}");
  for (const cand of start >= 0 && end > start ? [trimmed, trimmed.slice(start, end + 1)] : [trimmed]) {
    try {
      const rec = asPublicRecord(JSON.parse(cand));
      if (rec !== undefined) return rec;
    } catch { continue; }
  }
  return undefined;
}

const surfaceTokenSet = (text: string): Set<string> =>
  new Set(ftsSurfaceTokens(text.normalize("NFKC").toLowerCase()).map((tok) => tok.text).filter((tok) => tok.length >= 2));

function buildPublicRecallArgs(
  query: string, isoClock: string | undefined, maxResults: number,
  options?: Readonly<{
    includeIssuedSpans?: boolean; queryCoordinates?: CallerQueryCoordinates;
    taskEvidence?: CallerTaskEvidenceRequest; responseView?: "passage" | "full";
  }>
): Record<string, unknown> {
  return {
    query,
    ...(isoClock === undefined || isoClock.length === 0 ? {} : { source_observed_at: isoClock }),
    max_results: maxResults, scope_class: "project", enumeration_policy: "native_query",
    result_kind_view: "source_only", response_view: options?.responseView ?? "passage",
    ...(options?.includeIssuedSpans === true ? { include_issued_spans: true } : {}),
    ...(options?.queryCoordinates === undefined ? {} : { query_coordinates: options.queryCoordinates }),
    ...(options?.taskEvidence === undefined ? {} : { task_evidence: options.taskEvidence }),
    protocol_version: 1, supports_source_evidence: true
  };
}

function formatPlannerInput(question: string, questionDate: string, initialRecall: unknown): string {
  const formattedDate = formatIsoWithUtcWeekday(questionDate) ?? questionDate;
  const snippetLines = collectPublicRecallRows(initialRecall).slice(0, 14).map((row, idx) => {
    const label = typeof row.label === "string" ? row.label : `R${String(idx + 1).padStart(2, "0")}`;
    const st = asPublicRecord(row.source_time);
    const date = st?.kind === "known" && typeof st.at === "string" ? st.at.slice(0, 10) : "";
    return `[${label}${date ? ` | date=${date}` : ""}] ${publicRecallContentText(row).replace(/\s+/gu, " ").trim().slice(0, 280)}`;
  });
  const dirLines = collectDirectoryRows(initialRecall)
    .filter((entry) => entry.in_pool !== true && typeof entry.label === "string" && typeof entry.line === "string")
    .slice(0, 28)
    .map((entry) => `[${String(entry.label)}${typeof entry.date === "string" ? ` | date=${entry.date.slice(0, 10)}` : ""}] ${String(entry.line).slice(0, 200)}`);
  return [
    `Current date: ${formattedDate}`, `Question: ${question}`,
    `Initial snippets:\n${snippetLines.length > 0 ? snippetLines.join("\n") : "(none)"}`,
    `Directory lines:\n${dirLines.length > 0 ? dirLines.join("\n") : "(none)"}`
  ].join("\n\n");
}

function collectObservedCorpusDayBounds(initialRecall: unknown): { readonly minMs: number; readonly maxMs: number } | undefined {
  const dayMs: number[] = [];
  const pushDay = (iso: unknown): void => {
    const day = typeof iso === "string" ? iso.slice(0, 10) : "";
    if (!ISO_DATE_RE.test(day)) return;
    const ms = Date.parse(`${day}T00:00:00.000Z`);
    if (Number.isFinite(ms)) dayMs.push(ms);
  };
  for (const row of collectPublicRecallRows(initialRecall)) pushDay(asPublicRecord(row.source_time)?.at);
  for (const entry of collectDirectoryRows(initialRecall)) pushDay(entry.date);
  return dayMs.length === 0 ? undefined : { minMs: Math.min(...dayMs) - CORPUS_DATE_SLACK_MS, maxMs: Math.max(...dayMs) + CORPUS_DATE_SLACK_MS };
}

function parseNavigationPlan(
  raw: string,
  question: string,
  validLabels: ReadonlySet<string>,
  corpusBounds: { readonly minMs: number; readonly maxMs: number } | undefined
): NavigationPlan {
  const rec = parseJsonLenient(raw);
  if (rec === undefined) return { status: "fallback", bridgeQueries: [], directoryLabels: [], objective: { kind: "open_qa" } };
  const intervals = (Array.isArray(rec.question_time_intervals) ? rec.question_time_intervals : [])
    .map(asPublicRecord)
    .filter((iv): iv is Record<string, unknown> => {
      if (iv === undefined || typeof iv.start !== "string" || typeof iv.end !== "string") return false;
      if (!ISO_DATE_RE.test(iv.start) || !ISO_DATE_RE.test(iv.end) || iv.start > iv.end) return false;
      if (corpusBounds === undefined) return true;
      const sMs = Date.parse(`${iv.start}T00:00:00.000Z`), eMs = Date.parse(`${iv.end}T00:00:00.000Z`);
      return eMs >= corpusBounds.minMs && sMs <= corpusBounds.maxMs;
    })
    .slice(0, 4).map((iv) => ({ start: String(iv.start), end: String(iv.end) }));
  const rawConditions = Array.isArray(rec.evidence_conditions) ? rec.evidence_conditions.slice(0, 2) : [];
  const coordCandidate = CallerQueryCoordinatesSchema.safeParse({
    ...(intervals.length > 0 ? { question_time: { intervals } } : {}),
    ...(rawConditions.length > 0 ? { evidence_conditions: rawConditions, evidence_relation: "derived" as const } : {})
  });
  const seenQ = new Set<string>([question.trim().toLowerCase()]);
  const bridgeQueries: string[] = [];
  for (const item of Array.isArray(rec.bridge_queries) ? rec.bridge_queries : []) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().slice(0, 160);
    if (cleaned.length < 2 || seenQ.has(cleaned.toLowerCase())) continue;
    seenQ.add(cleaned.toLowerCase()); bridgeQueries.push(cleaned);
    if (bridgeQueries.length >= MAX_BRIDGE_QUERIES) break;
  }
  const directoryLabels = (Array.isArray(rec.directory_labels) ? rec.directory_labels : [])
    .filter((l): l is string => typeof l === "string" && RECALL_LABEL_RE.test(l) && validLabels.has(l))
    .slice(0, MAX_DIRECTORY_LABELS);
  const objRaw = rec.objective_kind;
  const objective: TaskObjective = objRaw === "exact_count" || objRaw === "enumerate" || objRaw === "latest" ? { kind: objRaw } : { kind: "open_qa" };
  const sortRaw = rec.identity_sort;
  const identitySort: ObservationIdentitySort | undefined = sortRaw === "event_instance" ? { kind: "event_instance" }
    : sortRaw === "weekday_slot" ? { kind: "recurrence_slot", projection: "weekday" }
      : sortRaw === "activity_slot" ? { kind: "recurrence_slot", projection: "activity_slot" }
        : sortRaw === "entity" ? { kind: "entity" } : undefined;
  return {
    status: "ok",
    ...(coordCandidate.success && Object.keys(coordCandidate.data).length > 0 ? { queryCoordinates: coordCandidate.data } : {}),
    bridgeQueries, directoryLabels, objective,
    ...(identitySort === undefined ? {} : { identitySort })
  };
}

/** Plans public coordinates, multi-hop bridge queries, and directory opens in 1 bounded LLM call. */
export async function planPublicRecallNavigation(input: Readonly<{
  question: string; questionDate: string; initialRecall: unknown; chat: QaChatFn;
}>): Promise<NavigationPlan> {
  const validLabels = new Set<string>([
    ...collectDirectoryRows(input.initialRecall).filter((r) => r.in_pool !== true && typeof r.label === "string").map((r) => String(r.label)),
    ...collectPublicRecallRows(input.initialRecall).map((r, i) => typeof r.label === "string" ? r.label : `R${String(i + 1).padStart(2, "0")}`)
  ]);
  const corpusBounds = collectObservedCorpusDayBounds(input.initialRecall);
  try {
    return parseNavigationPlan(
      await input.chat(COORDINATE_PLANNER_SYSTEM, formatPlannerInput(input.question, input.questionDate, input.initialRecall)),
      input.question, validLabels, corpusBounds
    );
  } catch {
    return { status: "fallback", bridgeQueries: [], directoryLabels: [], objective: { kind: "open_qa" } };
  }
}

interface CandidateSpanMenuEntry {
  readonly ref: string; readonly text: string; readonly deliveryId?: string; readonly label?: string;
  readonly sourceTarget?: SourceOpenTarget; readonly startByte: number; readonly endByte: number; readonly spanId: string;
}

function parseCleanSourceTarget(rawTarget: unknown): SourceOpenTarget | undefined {
  const rec = asPublicRecord(rawTarget);
  if (rec === undefined) return undefined;
  const parsed = SourceOpenTargetSchema.safeParse({
    root_kind: rec.root_kind, root_id: rec.root_id, source_version: rec.source_version, content_digest: rec.content_digest,
    ...(rec.evidence_object_id == null ? {} : { evidence_object_id: rec.evidence_object_id })
  });
  return parsed.success ? parsed.data : undefined;
}

function collectCandidateSpanMenu(
  passageRecalls: readonly unknown[], pointerResponses: readonly unknown[], focusTokens: ReadonlySet<string>
): CandidateSpanMenuEntry[] {
  const scored: Array<CandidateSpanMenuEntry & { readonly score: number }> = [];
  const seenSpanIds = new Set<string>();
  const pushSpan = (entry: Omit<CandidateSpanMenuEntry, "ref">, kind: unknown): void => {
    if (seenSpanIds.has(entry.spanId)) return;
    const trimmed = entry.text.trim();
    if (trimmed.length < 10 || trimmed.length > 420) return;
    let overlap = 0;
    for (const tok of surfaceTokenSet(trimmed)) if (focusTokens.has(tok)) overlap += 1;
    if (overlap === 0) return;
    const kindBonus = kind === "sentence" || kind === "clause" ? 2 : kind === "line" ? 1 : 0;
    seenSpanIds.add(entry.spanId);
    scored.push({ ...entry, ref: "", score: overlap * 3 + kindBonus });
  };
  for (const recall of passageRecalls) {
    const rec = asPublicRecord(recall);
    const deliveryId = typeof rec?.delivery_id === "string" ? rec.delivery_id : undefined;
    if (deliveryId === undefined || !Array.isArray(rec?.items)) continue;
    for (const rawItem of rec.items) {
      const item = asPublicRecord(rawItem);
      const label = typeof item?.label === "string" && RECALL_LABEL_RE.test(item.label) ? item.label : undefined;
      if (label === undefined || !Array.isArray(item?.fragments)) continue;
      for (const rawFrag of item.fragments) {
        const frag = asPublicRecord(rawFrag);
        if (typeof frag?.start_byte !== "number" || typeof frag?.end_byte !== "number" || !Array.isArray(frag.issued_spans)) continue;
        for (const rawSpan of frag.issued_spans) {
          const sp = asPublicRecord(rawSpan);
          if (typeof sp?.span_id === "string" && typeof sp.text === "string") {
            pushSpan({ deliveryId, label, startByte: frag.start_byte, endByte: frag.end_byte, spanId: sp.span_id, text: sp.text }, sp.kind);
          }
        }
      }
    }
  }
  for (const ptr of pointerResponses) {
    const rec = asPublicRecord(ptr);
    const collectPointerSlice = (rawTarget: unknown, rawSpan: unknown, rawIssued: unknown): void => {
      const target = parseCleanSourceTarget(rawTarget), span = asPublicRecord(rawSpan);
      if (target === undefined || typeof span?.content_start !== "number" || typeof span?.content_end !== "number" || !Array.isArray(rawIssued)) return;
      for (const item of rawIssued) {
        const sp = asPublicRecord(item);
        if (typeof sp?.span_id === "string" && typeof sp.text === "string") {
          pushSpan({ sourceTarget: target, startByte: span.content_start, endByte: span.content_end, spanId: sp.span_id, text: sp.text }, sp.kind);
        }
      }
    };
    const content = asPublicRecord(rec?.content);
    collectPointerSlice(rec?.target, content?.span, content?.issued_spans);
    for (const rawAdj of Array.isArray(rec?.adjacent_context) ? rec.adjacent_context : []) {
      const adj = asPublicRecord(rawAdj);
      collectPointerSlice(adj?.target, adj?.span, adj?.issued_spans);
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, MAX_SPAN_MENU).map(( { score: _s, ...entry }, idx) => ({
    ...entry, ref: `C${String(idx + 1).padStart(2, "0")}`
  }));
}

async function buildTaskEvidenceProposals(input: Readonly<{
  question: string; questionDate: string; plan: NavigationPlan; menu: readonly CandidateSpanMenuEntry[]; chat: QaChatFn;
}>): Promise<{ readonly request: CallerTaskEvidenceRequest; readonly status: "ok" | "empty" | "fallback"; readonly count: number }> {
  const baseContract = {
    objective: input.plan.objective,
    ...(input.plan.identitySort === undefined ? {} : { identity_sort: input.plan.identitySort })
  };
  const fallback = (status: "empty" | "fallback") => ({
    request: CallerTaskEvidenceRequestSchema.parse({
      mode: "select", max_observation_steps: MAX_TASK_EVIDENCE_OBSERVATION_STEPS, contract: baseContract
    }), status, count: 0
  });
  if (input.menu.length === 0) return fallback("empty");
  const byRef = new Map(input.menu.map((m) => [m.ref, m]));
  const menuText = input.menu.map((m) => `[${m.ref}] "${m.text.replace(/\s+/gu, " ").trim()}"`).join("\n");
  try {
    const raw = await input.chat(PROPOSAL_GROUNDING_SYSTEM, `Current date: ${input.questionDate}\nQuestion: ${input.question}\n\nCandidate spans:\n${menuText}`);
    const parsed = parseJsonLenient(raw);
    if (parsed === undefined || !Array.isArray(parsed.observations)) return fallback("fallback");
    const proposals: CallerObservationProposal[] = [], seenRefs = new Set<string>();
    for (const rawObs of parsed.observations.slice(0, 12)) {
      const obs = asPublicRecord(rawObs);
      const ref = typeof obs?.ref === "string" ? obs.ref.trim().toUpperCase() : "";
      const target = byRef.get(ref);
      if (target === undefined || seenRefs.has(ref)) continue;
      seenRefs.add(ref);
      const subj = obs?.subject_match === "false" || obs?.subject_match === "unknown" ? obs.subject_match : "true";
      const cat = obs?.category_match === "false" || obs?.category_match === "unknown" ? obs.category_match : "true";
      const real = obs?.realization_state === "realized_historical" || obs?.realization_state === "planned_or_hypothetical" || obs?.realization_state === "unknown"
        ? obs.realization_state : "realized_current";
      const slug = typeof obs?.entity_slug === "string" && ENTITY_SLUG_RE.test(obs.entity_slug.trim()) ? obs.entity_slug.trim() : undefined;
      const cand = CallerObservationProposalSchema.safeParse({
        observation_id: `prop-${proposals.length + 1}`, mention_span_id: target.spanId,
        exposure_start_byte: target.startByte, exposure_end_byte: target.endByte,
        ...(target.deliveryId !== undefined && target.label !== undefined
          ? { delivery_id: target.deliveryId, label: target.label } : { source_target: target.sourceTarget }),
        subject_match: subj, category_match: cat, realization_state: real,
        ...(slug === undefined ? {} : { canonical_key: slug, bindings: { entity: slug } })
      });
      if (cand.success) proposals.push(cand.data);
    }
    return {
      request: CallerTaskEvidenceRequestSchema.parse({
        mode: "select", max_observation_steps: MAX_TASK_EVIDENCE_OBSERVATION_STEPS, contract: baseContract,
        ...(proposals.length === 0 ? {} : { observation_proposals: proposals })
      }),
      status: proposals.length > 0 ? "ok" : "empty",
      count: proposals.length
    };
  } catch {
    return fallback("fallback");
  }
}

async function acquireHybridPointers(input: Readonly<{
  question: string; initialRecall: unknown; directoryLabels: readonly string[];
  bridgeQueries: readonly string[]; bridgeResponses: readonly unknown[];
  runOpenPointer: (args: Record<string, unknown>) => Promise<unknown>;
}>): Promise<{
  readonly pointerResponses: unknown[]; readonly stats: PublicQaAcquisitionStats;
  readonly openedSlotKeys: ReadonlySet<string>; readonly openedSlotRootIds: ReadonlyMap<string, string>;
  readonly openedSlotCoverage: ReadonlyMap<string, OpenedSlotCoverage>;
}> {
  const openFullPointer = async (args: Record<string, unknown>) =>
    input.runOpenPointer({ ...args, response_view: "full", include_issued_spans: true });
  const openedSlotKeys = new Set<string>();
  const openedSlotRootIds = new Map<string, string>();
  const openedSlotCoverage = new Map<string, OpenedSlotCoverage>();
  const mergeOpenedSlots = (acq: PublicQaAcquisitionResult): void => {
    for (const key of acq.openedSlotKeys) openedSlotKeys.add(key);
    for (const [key, rootId] of acq.openedSlotRootIds) openedSlotRootIds.set(key, rootId);
    for (const [key, cov] of acq.openedSlotCoverage) openedSlotCoverage.set(key, cov);
  };
  const initialAcq = await acquirePublicQaPassages({
    question: input.question, initialRecall: input.initialRecall,
    preferredDirectoryLabels: input.directoryLabels, preferZeroStartUnderBytes: PREFER_ZERO_START_UNDER_BYTES,
    maxOpenPointerCalls: 10, runOpenPointer: openFullPointer
  });
  mergeOpenedSlots(initialAcq);
  const pointerResponses = [...initialAcq.pointerResponses];
  let { openPointerAttempts, openPointerCalls, openPointerFailures, incompleteContinuations, directoryOpens, shortTurnExpansions } = initialAcq.stats;
  for (const [idx, br] of input.bridgeResponses.entries()) {
    const rem = MAX_OPEN_POINTER_TOTAL - openPointerAttempts;
    if (rem <= 0) break;
    const brAcq = await acquirePublicQaPassages({
      question: `${input.question} ${input.bridgeQueries[idx] ?? ""}`, initialRecall: br,
      preferZeroStartUnderBytes: PREFER_ZERO_START_UNDER_BYTES,
      maxOpenPointerCalls: Math.min(2, rem), runOpenPointer: openFullPointer
    });
    mergeOpenedSlots(brAcq);
    pointerResponses.push(...brAcq.pointerResponses);
    openPointerAttempts += brAcq.stats.openPointerAttempts;
    openPointerCalls += brAcq.stats.openPointerCalls;
    openPointerFailures += brAcq.stats.openPointerFailures;
    incompleteContinuations += brAcq.stats.incompleteContinuations;
    directoryOpens += brAcq.stats.directoryOpens;
    shortTurnExpansions += brAcq.stats.shortTurnExpansions;
  }
  return {
    pointerResponses, openedSlotKeys, openedSlotRootIds, openedSlotCoverage,
    stats: { openPointerAttempts, openPointerCalls, openPointerFailures, incompleteContinuations, directoryOpens, shortTurnExpansions }
  };
}

function mergeTopAnchorsWithMapHits(
  convergedCandidates: readonly QaDeliveredCandidate[], allPacked: readonly QaDeliveredCandidate[]
): QaDeliveredCandidate[] {
  const kept = new Set<QaDeliveredCandidate>();
  const out: QaDeliveredCandidate[] = [];
  let chars = 0;
  for (const cand of [...allPacked.slice(0, TOP_TIER_ANCHOR_PASSAGES), ...convergedCandidates]) {
    if (kept.has(cand)) continue;
    if (out.length >= MAX_DISTILLED_UNION_PASSAGES || (out.length >= TOP_TIER_ANCHOR_PASSAGES && chars + cand.content.length > MAX_DISTILLED_UNION_CHARS)) {
      continue;
    }
    kept.add(cand); out.push(cand); chars += cand.content.length;
  }
  return out;
}

function collectAdmittedObjectKeys(
  request: CallerTaskEvidenceRequest,
  openedSlotRootIds: ReadonlyMap<string, string>
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const prop of request.observation_proposals ?? []) {
    if (prop.source_target !== undefined) keys.add(prop.source_target.root_id);
    if (prop.delivery_id !== undefined && prop.label !== undefined) {
      const slotKey = `${prop.delivery_id}:${prop.label}`;
      keys.add(slotKey);
      const rootId = openedSlotRootIds.get(slotKey);
      if (rootId !== undefined) keys.add(rootId);
    }
  }
  return keys;
}

/** Executes the bounded 2-call public navigation, hybrid pointer expansion, and server-bound proposal loop. */
export async function runPublicQaNavigation(input: RunPublicQaNavigationInput): Promise<PublicQaNavigationResult> {
  const initialRecall = await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 24, { includeIssuedSpans: true }));
  const plan = await planPublicRecallNavigation({
    question: input.question, questionDate: input.questionDate, initialRecall, chat: input.chat
  });
  const bridgeQueries = plan.bridgeQueries.length > 0 ? plan.bridgeQueries : plan.queryCoordinates !== undefined ? [input.question] : [];
  const bridgeResponses: unknown[] = [];
  for (const bq of bridgeQueries) {
    bridgeResponses.push(await input.runRecall(buildPublicRecallArgs(bq, input.isoClock, 24, {
      includeIssuedSpans: true, ...(plan.queryCoordinates === undefined ? {} : { queryCoordinates: plan.queryCoordinates })
    })));
  }
  const pointerAcq = await acquireHybridPointers({
    question: input.question, initialRecall, directoryLabels: plan.directoryLabels,
    bridgeQueries, bridgeResponses, runOpenPointer: input.runOpenPointer
  });
  const focusTokens = surfaceTokenSet([input.question, ...bridgeQueries].join(" "));
  const menu = collectCandidateSpanMenu([initialRecall, ...bridgeResponses], pointerAcq.pointerResponses, focusTokens);
  const proposed = await buildTaskEvidenceProposals({
    question: input.question, questionDate: input.questionDate, plan, menu, chat: input.chat
  });
  const finalRecallOpts = {
    responseView: "full" as const,
    ...(plan.queryCoordinates === undefined ? {} : { queryCoordinates: plan.queryCoordinates })
  };
  let effectiveTaskEvidence = proposed.request;
  let finalRecall: unknown;
  try {
    finalRecall = await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 20, {
      ...finalRecallOpts, taskEvidence: effectiveTaskEvidence
    }));
  } catch {
    effectiveTaskEvidence = CallerTaskEvidenceRequestSchema.parse({
      mode: "select", max_observation_steps: MAX_TASK_EVIDENCE_OBSERVATION_STEPS, contract: proposed.request.contract
    });
    finalRecall = await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 20, {
      ...finalRecallOpts, taskEvidence: effectiveTaskEvidence
    }));
  }

  const packed = packDeliveredPassagesForReader({
    finalRecall, initialRecall, bridgeResponses, pointerResponses: pointerAcq.pointerResponses,
    admittedRootIds: collectAdmittedObjectKeys(effectiveTaskEvidence, pointerAcq.openedSlotRootIds),
    openedSlotKeys: pointerAcq.openedSlotKeys, openedSlotCoverage: pointerAcq.openedSlotCoverage,
    ...(input.workspaceId === undefined ? {} : { workspaceId: input.workspaceId }),
    maxPackedPassages: 56, passageCharBudget: 44_000
  });
  const totalPackedChars = packed.passages.reduce((sum, item) => sum + item.content.length, 0);
  const converged = packed.passages.length > 16 || totalPackedChars > 18_000
    ? await convergeQaCandidates({ delivered: packed.passages, question: input.question, questionDate: input.questionDate, chat: input.chat, forceMap: true })
    : { candidates: packed.passages, pinnedExcerpts: [], mapInvoked: false };
  const distilledPassages = converged.mapInvoked ? mergeTopAnchorsWithMapHits(converged.candidates, packed.passages) : [...packed.passages];

  return {
    initialRecall, bridgeResponses, pointerResponses: pointerAcq.pointerResponses, finalRecall,
    taskEvidence: effectiveTaskEvidence, distilledPassages, pinnedExcerpts: converged.pinnedExcerpts, mapInvoked: converged.mapInvoked,
    stats: {
      ...pointerAcq.stats, plannerStatus: plan.status, bridgeRecallCalls: bridgeResponses.length,
      issuedSpansOffered: menu.length, admittedProposalsSent: effectiveTaskEvidence.observation_proposals?.length ?? 0,
      proposalStatus: proposed.status
    }
  };
}
