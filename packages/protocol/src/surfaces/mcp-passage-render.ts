import { AlayaError } from "../shared/alaya-error.js";
import { utf8ByteLength } from "../shared/utf8-byte-length.js";
import { jsonStringChunks } from "../shared/json-string-chunks.js";
import { sourceDisclosure } from "../recall/source-disclosure.js";
import {
  SoulOpenPointerPassageResponseSchema, SoulRecallPassageResponseSchema,
  type PassageContinuity, type PassageCoverage, type PassageDependencyExposure,
  type PassageDirectoryEntry, type PassageGovernedItem, type PassageItem,
  type PassageProductUpdate, type PassageSharedQualifiers, type PassageSourceDisclosure,
  type PassageSourceItem, type SoulOpenPointerPassageResponse, type SoulRecallPassageResponse
} from "./mcp-passage.js";

const UNSAFE_LINE_AND_BIDI_RE = /[\u0085\u061C\u200E\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069]/gu;
const LINE_BREAK_RE = /[\r\n\u0085\u2028\u2029]/u;
const SAFE_HEADER_TOKEN_RE = /^[A-Za-z0-9_.:-]+$/u;

/** Wire format for `renderPassageRecallText`: `compact_v2` is current (48.1.0+); `compact_v1` validates 48.0.0 archives; `legacy_v1` validates 47.1.0/47.2.0 archives. */
type PassageTextFormat = "compact_v2" | "compact_v1" | "legacy_v1";
export type RenderPassageTextOptions = Readonly<{
  readonly format?: PassageTextFormat;
  readonly writeLine?: (line: string) => void;
  readonly writeChunk?: (chunk: string) => void;
}>;
type PassageLines = { push(line: string): void; pushQuoted?: (prefix: string, text: string, suffix: string) => void };

function streamingPassageLines(write: (chunk: string) => void): PassageLines {
  let first = true;
  const start = () => { if (!first) write("\n"); first = false; };
  return {
    push(line) { start(); write(line); },
    pushQuoted(prefix, text, suffix) {
      start(); write(prefix);
      for (const chunk of jsonStringChunks(text)) write(escapeUnsafeLineAndBidi(chunk));
      write(suffix);
    }
  };
}

function appendQuotedLine(lines: PassageLines, prefix: string, text: string, suffix = ""): void {
  if (lines.pushQuoted !== undefined) lines.pushQuoted(prefix, text, suffix);
  else lines.push(`${prefix}${quotePassageText(text)}${suffix}`);
}

function escapeUnsafeLineAndBidi(text: string): string {
  return text.replace(UNSAFE_LINE_AND_BIDI_RE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** JSON-quotes text and escapes Unicode line separators and bidi control characters. */
export function quotePassageText(value: string): string {
  return escapeUnsafeLineAndBidi(JSON.stringify(value));
}

function headerToken(value: string): string {
  return SAFE_HEADER_TOKEN_RE.test(value) ? value : quotePassageText(value);
}

/** Deterministic protocol-owned text renderer for `soul.recall(response_view: "passage")`. */
export function renderPassageRecallText(
  response: SoulRecallPassageResponse,
  options?: RenderPassageTextOptions
): string {
  return renderValidatedPassageRecallText(SoulRecallPassageResponseSchema.parse(response), options);
}

/** The recall finalizer can stream a sealed schema result with its typed receipt. */
export function renderValidatedPassageRecallText(
  validated: SoulRecallPassageResponse,
  options?: RenderPassageTextOptions
): string {
  const format: PassageTextFormat = options?.format ?? "compact_v2";
  const compact = format !== "legacy_v1";
  const handleMode = format === "compact_v2";
  const collected: string[] = [];
  const lines: PassageLines = options?.writeChunk !== undefined ? streamingPassageLines(options.writeChunk)
    : options?.writeLine === undefined ? collected : { push: options.writeLine };
  lines.push(formatRecallHeader(validated, handleMode));
  appendRecallMetaLines(lines, validated, compact, handleMode);
  const dir = validated.directory;
  const hasDirectory = dir !== undefined && dir.length > 0;
  const hasUpdates = validated.product_updates !== undefined && validated.product_updates.length > 0;
  if (validated.items.length === 0 && !hasDirectory && !hasUpdates) {
    lines.push(`  ! ${quotePassageText(compact ? "empty recall page: no items delivered on this page" : "empty recall page: no matching items")}`);
  }
  for (const item of validated.items) appendPassageItemLines(lines, item, compact);
  if (hasDirectory) {
    const hoisting = compact ? analyzeDirectoryHoisting(dir) : {};
    const dirBanner = ["DIRECTORY", `count=${dir.length}`];
    if (hoisting.uniformProducer !== undefined) dirBanner.push(`all_derived:${hoisting.uniformProducer}`);
    if (hoisting.uniformOpening !== undefined) {
      dirBanner.push(`all_openings=${formatAttributionStatus("quoted", hoisting.uniformOpening.recorded_role)}`);
    }
    dirBanner.push('note="derived navigation summaries; open with soul.open_pointer"');
    lines.push(`[${dirBanner.join(" | ")}]`);
    for (const entry of dir) appendDirectoryLines(lines, entry, hoisting, compact);
  }
  return collected.join("\n");
}

/** Deterministic protocol-owned text renderer for `soul.open_pointer(response_view: "passage")`. */
export function renderPassageOpenPointerText(response: SoulOpenPointerPassageResponse): string {
  const validated = SoulOpenPointerPassageResponseSchema.parse(response);
  const parts = ["PASSAGE READ v1"];
  if (validated.delivery_id !== undefined) parts.push(`delivery_id=${headerToken(validated.delivery_id)}`);
  if (validated.label !== undefined) parts.push(`label=${validated.label}`);
  if (validated.as_of !== undefined) parts.push(`as_of=${headerToken(validated.as_of)}`);
  const lines: string[] = [`[${parts.join(" | ")}]`];
  appendPassageItemLines(lines, validated.item, false);
  for (const adj of validated.adjacent ?? []) {
    const adjParts = [`ADJ ${adj.relation}`, `step=${adj.step}`];
    if (adj.delivery_id !== undefined) adjParts.push(`delivery_id=${headerToken(adj.delivery_id)}`);
    if (adj.label !== undefined) adjParts.push(`label=${adj.label}`);
    if (adj.passage.source_target !== undefined) {
      adjParts.push(`source_target=${quotePassageText(JSON.stringify(adj.passage.source_target))}`);
    }
    lines.push(`[${adjParts.join(" | ")}]`);
    appendPassageItemLines(lines, adj.passage, false);
  }
  return lines.join("\n");
}

/** Renders either validated passage output (`page` or `read`) deterministically. */
export function renderPassageToolOutputText(
  output: SoulRecallPassageResponse | SoulOpenPointerPassageResponse,
  options?: RenderPassageTextOptions
): string {
  if (output.passage_kind === "page") return renderPassageRecallText(output, options);
  if (output.passage_kind === "read") return renderPassageOpenPointerText(output);
  throw new AlayaError("VALIDATION", "Unexpected passage_kind");
}

function formatRecallHeader(response: SoulRecallPassageResponse, compact: boolean): string {
  const parts = ["PASSAGE PAGE v1", `delivery_id=${headerToken(response.delivery_id)}`];
  if (response.as_of !== undefined) parts.push(`as_of=${headerToken(response.as_of)}`);
  if (compact) {
    parts.push(`matched_sources=${response.total_count}`, `page_items=${response.items.length}`);
  } else {
    parts.push(`total_count=${response.total_count}`, `items=${response.items.length}`);
  }
  if (response.directory !== undefined) parts.push(`directory=${response.directory.length}`);
  if (response.page_purpose !== undefined) parts.push(`purpose=${response.page_purpose}`);
  if (response.order_status !== undefined) parts.push(`order=${response.order_status}`);
  return `[${parts.join(" | ")}]`;
}

function appendRecallMetaLines(
  lines: PassageLines,
  response: SoulRecallPassageResponse,
  compact: boolean,
  handleMode: boolean
): void {
  if (response.degradation_reason !== undefined && response.degradation_reason !== null) {
    lines.push(`  ! ${quotePassageText(`degradation_reason: ${response.degradation_reason}`)}`);
  }
  if (response.completeness !== undefined) {
    const c = response.completeness;
    lines.push(
      `[COMPLETENESS | logical=${c.logical_index} | observed=${c.observed_coverage} | transport=${c.transport} | payload=${c.payload} | representation=${c.representation}]`
    );
  }
  if (response.active_constraints !== undefined && response.active_constraints.length > 0) {
    const count = response.active_constraints_count ?? response.active_constraints.length;
    const comp = response.active_constraints_completeness === undefined ? "" : ` | completeness=${response.active_constraints_completeness}`;
    lines.push(`[ACTIVE CONSTRAINTS | count=${count}${comp}]`);
    for (const c of response.active_constraints) lines.push(`  ! ${quotePassageText(`[${c.object_kind}:${c.object_id}] ${c.content}`)}`);
  } else if (response.active_constraints_completeness === "incomplete") {
    lines.push(`  ! ${quotePassageText("active_constraints_completeness: incomplete")}`);
  }
  if (response.shared_qualifiers !== undefined) {
    lines.push(formatSharedQualifiers(response.shared_qualifiers, compact));
    const sharedDeps = response.shared_qualifiers.semantic_dependencies;
    if (sharedDeps !== undefined && !(compact && isTrivialUnknownDeps(sharedDeps))) {
      appendDependencyLines(lines, sharedDeps, "shared ");
    }
  }
  if (response.product_updates !== undefined && response.product_updates.length > 0) appendProductUpdateLines(lines, response.product_updates);
  if (response.continuation !== undefined && response.continuation !== null) {
    lines.push(
      handleMode
        ? `[CONTINUATION | next_page=true | continuation=${headerToken(response.delivery_id)} | cursor=${headerToken(response.continuation.cursor)} | expires_at=${headerToken(response.continuation.expires_at)}]`
        : `[CONTINUATION | next_page=true | cursor=${headerToken(response.continuation.cursor)} | expires_at=${headerToken(response.continuation.expires_at)} | continuation_json=${quotePassageText(JSON.stringify(response.continuation))}]`
    );
  }
  if (response.task_delivery_receipt !== undefined) {
    const r = response.task_delivery_receipt;
    const stop = r.execution_stop_reason ? ` | stop=${headerToken(r.execution_stop_reason)}` : "";
    const rejected = r.rejected_observation_proposals?.length ? ` | rejected_proposals=${r.rejected_observation_proposals.length}` : "";
    const answerMin = r.task_answer_bounds.min ?? "null";
    const answerMax = r.task_answer_bounds.max ?? "null";
    lines.push(
      `[TASK DELIVERY | semantic_status=${headerToken(r.semantic_status)} | scope_status=${headerToken(r.scope_status)} | execution_status=${headerToken(r.execution_status)}${stop} | observed=${r.observed_count_bounds.min}..${r.observed_count_bounds.max ?? "open"} | answer=${answerMin}..${answerMax}${rejected}]`
    );
  }
}

function appendProductUpdateLines(lines: PassageLines, updates: readonly PassageProductUpdate[]): void {
  for (const update of updates) {
    const target = update.product.target;
    const targetParts = target.kind === "memory_entry"
      ? [`target=memory_entry:${headerToken(target.object_id)}@${headerToken(target.source_revision)}`]
      : [
          "target=source_evidence",
          ...(target.label === undefined ? [] : [`label=${target.label}`]),
          ...(target.evidence_object_id == null ? [] : [`evidence_object_id=${headerToken(target.evidence_object_id)}`])
        ];
    const parts = [
      `UPDATE ${update.update_kind}`,
      ...targetParts,
      `revision=${headerToken(update.revision)}`,
      ...(update.previous_revision === undefined ? [] : [`previous_revision=${headerToken(update.previous_revision)}`]),
      `hypothesis=${headerToken(update.product.hypothesis_id)}`,
      `program_state=${headerToken(update.product.program_state)}`,
      `binding=${headerToken(update.product.binding_context)}`,
      `time_state=${headerToken(update.product.time_state)}`,
      ...(update.product.interpretation_node === undefined
        ? []
        : [`node=${headerToken(update.product.interpretation_node.packet_id)}/${headerToken(update.product.interpretation_node.hypothesis_id)}/${headerToken(update.product.interpretation_node.node_id)}`])
    ];
    lines.push(`[${parts.join(" | ")}]`);
  }
}

function isTrivialUnknownDeps(exposure: PassageDependencyExposure): boolean {
  return exposure.status === "unknown" &&
    exposure.prerequisites.length === 0 &&
    exposure.roots.every((r) => r.dependencies === undefined && r.previously_delivered !== true);
}

function quoteRootTuples(roots: PassageDependencyExposure["roots"]): string {
  return escapeUnsafeLineAndBidi(JSON.stringify(roots.map((r) => [r.occurrence_id, r.utf8_span[0], r.utf8_span[1]] as const)));
}

function formatSharedQualifiers(shared: PassageSharedQualifiers, compact: boolean): string {
  const parts = ["SHARED QUALIFIERS"];
  if (shared.source_disclosure !== undefined) parts.push(...disclosureParts(shared.source_disclosure));
  if (shared.semantic_dependencies !== undefined) {
    parts.push(`semantic_dependencies=${shared.semantic_dependencies.status}`);
    if (compact && isTrivialUnknownDeps(shared.semantic_dependencies)) {
      parts.push(`roots=${quoteRootTuples(shared.semantic_dependencies.roots)}`);
    }
  }
  return `[${parts.join(" | ")}]`;
}

function disclosureParts(d: PassageSourceDisclosure): string[] {
  const parts: string[] = [];
  if (d.material_kind !== undefined) parts.push(`material=${d.material_kind}`);
  if (d.source_binding !== undefined) parts.push(`binding=${d.source_binding}`);
  if (d.source_representation !== undefined) {
    parts.push(
      d.source_representation.kind === "canonical_projection" && d.source_representation.source_record_count !== undefined
        ? `rep=canonical_projection(${d.source_representation.source_record_count})`
        : `rep=${d.source_representation.kind}`
    );
  }
  if (d.evaluated_as_of !== undefined) parts.push(`evaluated_as_of=${headerToken(d.evaluated_as_of)}`);
  if (d.temporal_state !== undefined) parts.push(`temporal=${d.temporal_state}`);
  if (d.validity !== undefined) {
    parts.push(
      d.validity.kind === "bounded"
        ? `validity=[${headerToken(d.validity.from)},${headerToken(d.validity.to_exclusive)})`
        : d.validity.kind === "open"
          ? `validity=[${headerToken(d.validity.from)},inf)`
          : `validity=unknown:${d.validity.reason}`
    );
  }
  if (d.proof_use !== undefined) parts.push(`proof=${d.proof_use.kind}:${d.proof_use.qualification}`);
  return parts;
}

function appendPassageItemLines(lines: PassageLines, item: PassageItem, isRecallPage: boolean): void {
  if (item.kind === "source_passage") appendSourceItemLines(lines, item, isRecallPage);
  else appendGovernedItemLines(lines, item);
}

function appendSourceItemLines(lines: PassageLines, item: PassageSourceItem, isRecallPage: boolean): void {
  lines.push(formatSourceItemHeader(item, isRecallPage));
  if (item.source_disclosure !== undefined) {
    const parts = disclosureParts(item.source_disclosure);
    if (parts.length > 0) lines.push(`[QUALIFIERS | ${parts.join(" | ")}]`);
  }
  appendCommonAnnotations(lines, item);
  const deps = item.semantic_dependencies;
  if (deps !== undefined && !(isRecallPage && isTrivialUnknownDeps(deps)) &&
      (deps.status !== "complete" || deps.roots.length > 0 || deps.prerequisites.length > 0)) {
    appendDependencyLines(lines, deps);
  }
  if (!item.payload_available) {
    lines.push(`  ! ${quotePassageText("payload_available: false (source bytes omitted; open via soul.open_pointer)")}`);
    return;
  }
  if (item.fragments.length === 0) {
    const msg = item.coverage.requested_offset !== undefined
      ? `empty read at offset ${item.coverage.requested_offset}; retained end reached`
      : "empty source (0 bytes)";
    lines.push(`  ! ${quotePassageText(msg)}`);
    return;
  }
  appendFragmentLines(lines, item);
}

function formatDependencyRef(ref: { readonly occurrence_id: string; readonly source_id?: string }): string {
  return ref.source_id === undefined
    ? JSON.stringify({ occurrence_id: ref.occurrence_id })
    : JSON.stringify({ source_id: ref.source_id, occurrence_id: ref.occurrence_id });
}

function formatDependencyEdges(
  deps: readonly { readonly occurrence_id: string; readonly source_id?: string }[] | undefined
): string {
  if (deps === undefined) return "deps=unknown";
  if (deps.length === 0) return "deps=[]";
  return `deps=[${deps.map(formatDependencyRef).join(", ")}]`;
}

function appendDependencyLines(
  lines: PassageLines,
  exposure: PassageDependencyExposure,
  prefix = ""
): void {
  lines.push(
    `  ! ${quotePassageText(`${prefix}semantic_dependencies: ${exposure.status} (roots=${exposure.roots.length}, prerequisites=${exposure.prerequisites.length})`)}`
  );
  for (const root of exposure.roots) {
    const details = [`utf8_span=${root.utf8_span[0]}..${root.utf8_span[1]}`];
    if (root.previously_delivered === true) details.push("previously_delivered=true");
    details.push(formatDependencyEdges(root.dependencies));
    lines.push(`  ! ${quotePassageText(`dep_root[${JSON.stringify(root.occurrence_id)}] ${details.join(" | ")}`)}`);
  }
  for (const prereq of exposure.prerequisites) {
    const ref = prereq.reference === undefined ? "unknown" : formatDependencyRef(prereq.reference);
    const details = [`status=${prereq.status}`];
    if (prereq.utf8_span !== undefined) details.push(`utf8_span=${prereq.utf8_span[0]}..${prereq.utf8_span[1]}`);
    if (prereq.content_span !== undefined) details.push(`content_span=${prereq.content_span[0]}..${prereq.content_span[1]}`);
    if (prereq.next_offset !== undefined) details.push(`next_offset=${prereq.next_offset}`);
    details.push(formatDependencyEdges(prereq.dependencies));
    if (prereq.content !== undefined) details.push(`content=${JSON.stringify(prereq.content)}`);
    lines.push(`  ! ${quotePassageText(`dep[${ref}] ${details.join(" | ")}`)}`);
  }
}

function formatSourceItemHeader(item: PassageSourceItem, isRecallPage: boolean): string {
  const head = item.label ?? (item.rank !== undefined ? `#${item.rank}` : "SOURCE");
  const parts = [head];
  if (isRecallPage) {
    parts.push(item.rank !== undefined ? `source#${item.rank}` : "source");
  } else {
    if (item.rank !== undefined && item.label !== undefined) parts.push(`rank=${item.rank}`);
    parts.push("kind=source_passage");
  }
  parts.push(`time=${formatDisclosedTime(item.source_time)}`);
  if (item.recorded_role !== undefined) parts.push(`role=${headerToken(item.recorded_role)}`);
  parts.push(...coverageParts(item.coverage, isRecallPage));
  if (item.open_at !== undefined) parts.push(`open_at=${item.open_at}`);
  if (item.match !== undefined) parts.push(`match=${item.match.start_byte}..${item.match.end_byte}`);
  if (item.support !== undefined) parts.push(`support=${item.support.start_byte}..${item.support.end_byte}`);
  if (item.source_target !== undefined) parts.push(`source_target=${quotePassageText(JSON.stringify(item.source_target))}`);
  parts.push(...continuityParts(item.continuity, isRecallPage));
  if (isRecallPage && item.semantic_dependencies !== undefined && isTrivialUnknownDeps(item.semantic_dependencies)) {
    parts.push("deps=unknown", `roots=${quoteRootTuples(item.semantic_dependencies.roots)}`);
  }
  return `[${parts.join(" | ")}]`;
}

function appendFragmentLines(lines: PassageLines, item: PassageSourceItem): void {
  const firstStart = item.fragments[0]!.start_byte;
  if (firstStart > 0) {
    lines.push(`[GAP | bytes 0..${firstStart} | unread prefix]`);
  }
  for (let i = 0; i < item.fragments.length; i += 1) {
    const frag = item.fragments[i]!;
    if (i > 0 && frag.start_byte > item.fragments[i - 1]!.end_byte) {
      lines.push(`[GAP | bytes ${item.fragments[i - 1]!.end_byte}..${frag.start_byte} | unread interior]`);
    }
    if (frag.recorded_role !== undefined || frag.opening_quote !== undefined) {
      const fragParts = [`FRAGMENT`, `bytes ${frag.start_byte}..${frag.end_byte}`];
      if (frag.recorded_role !== undefined) fragParts.push(`role=${headerToken(frag.recorded_role)}`);
      if (frag.opening_quote !== undefined) fragParts.push(`opening=${quotePassageText(frag.opening_quote)}`);
      lines.push(`[${fragParts.join(" | ")}]`);
    }
    for (const line of textLines(frag.text)) {
      appendQuotedLine(lines, "  | ", line);
    }
    if (frag.issued_spans !== undefined) {
      for (const span of frag.issued_spans) {
        appendQuotedLine(lines,
          `[SPAN ${headerToken(span.span_id)} | bytes ${span.abs_start}..${span.abs_end} | kind=${headerToken(span.kind)} | text=`, span.text, "]");
      }
    }
  }
  if (item.coverage.more_after === true) {
    const lastEnd = item.fragments[item.fragments.length - 1]!.end_byte;
    const suffix = item.coverage.next_offset === lastEnd ? `; next_offset=${lastEnd}` : "";
    lines.push(`[GAP | bytes ${lastEnd}.. | unread suffix${suffix}]`);
  }
}

function* textLines(text: string): Generator<string> {
  let start = 0;
  for (let newline = text.indexOf("\n", start); newline !== -1; newline = text.indexOf("\n", start)) {
    yield text.slice(start, newline);
    start = newline + 1;
  }
  yield text.slice(start);
}

function appendGovernedItemLines(lines: PassageLines, item: PassageGovernedItem): void {
  const parts = [`OBJ ${headerToken(item.object_id)}`, `kind=${headerToken(item.object_kind)}`];
  if (item.rank !== undefined) parts.push(`rank=${item.rank}`);
  lines.push(`[${parts.join(" | ")}]`);
  if (item.text_disclosures !== undefined) {
    for (const slot of ["content", "gist", "excerpt"] as const) {
      const encoded = item.text_disclosures[slot];
      if (encoded === undefined) continue;
      const decoded = sourceDisclosure(encoded);
      const rep = decoded.source_representation;
      const dParts = disclosureParts({
        material_kind: decoded.material_kind,
        source_binding: decoded.source_binding,
        ...(rep === undefined
          ? {}
          : {
              source_representation: rep.kind === "canonical_projection"
                ? { kind: "canonical_projection", source_record_count: rep.source_record_ids.length }
                : rep
            }),
        evaluated_as_of: decoded.evaluated_as_of,
        validity: decoded.validity,
        temporal_state: decoded.temporal_state,
        proof_use: decoded.proof_use
      });
      if (decoded.source_time !== undefined) dParts.push(`time=${formatDisclosedTime(decoded.source_time)}`);
      lines.push(`[TEXT DISCLOSURE ${slot} | ${dParts.join(" | ")}]`);
    }
  }
  if (item.payload_available === false) {
    lines.push(`  ! ${quotePassageText("payload_available: false [payload unavailable]")}`);
  } else if (item.text !== undefined && item.text !== null) {
    for (const line of textLines(item.text)) {
      appendQuotedLine(lines, "  | ", line);
    }
  }
  if (item.gist !== undefined && item.gist !== null) {
    lines.push(`  > ${quotePassageText(`gist: ${item.gist}`)}`);
  }
  if (item.excerpt !== undefined && item.excerpt !== null && item.excerpt !== item.text) {
    lines.push(`  > ${quotePassageText(`excerpt: ${item.excerpt}`)}`);
  }
  if (item.domain_tags !== undefined && item.domain_tags.length > 0) {
    lines.push(`  > ${quotePassageText(`domain_tags: ${item.domain_tags.join(", ")}`)}`);
  }
  if (item.evidence_refs !== undefined && item.evidence_refs.length > 0) {
    lines.push(`  > ${quotePassageText(`evidence_refs: ${item.evidence_refs.join(", ")}`)}`);
  }
  appendCommonAnnotations(lines, item);
}

function appendCommonAnnotations(
  lines: PassageLines,
  item: Pick<PassageItem, "pending_incomplete" | "staged_warnings" | "source_lookup_reasons" | "evidence_pointers">
): void {
  if (item.pending_incomplete === true) {
    lines.push(`  ! ${quotePassageText("pending_incomplete: true")}`);
  }
  for (const w of item.staged_warnings ?? []) {
    lines.push(`  ! ${quotePassageText(`[warning:${w.severity}:${w.kind}] ${w.summary}`)}`);
  }
  for (const reason of item.source_lookup_reasons ?? []) {
    const args = reason.arguments.map((a) => `${a.role}=${a.phrase}`).join(", ");
    lines.push(`  ! ${quotePassageText(`lookup_reason(${reason.predicate_key}): ${args}`)}`);
  }
  if (item.evidence_pointers !== undefined && item.evidence_pointers.length > 0) {
    lines.push(`  ! ${quotePassageText(`evidence_pointers: ${item.evidence_pointers.join(", ")}`)}`);
  }
}

interface DirectoryHoisting {
  readonly uniformProducer?: PassageDirectoryEntry["producer"];
  readonly uniformOpening?: { readonly recorded_role?: string };
}

function analyzeDirectoryHoisting(directory: readonly PassageDirectoryEntry[]): DirectoryHoisting {
  if (directory.length < 2) return {};
  const first = directory[0]!;
  const uniformProducer = directory.every((e) => e.producer === first.producer) ? first.producer : undefined;
  const firstAttr = first.attribution;
  const canHoistOpening = firstAttr?.status === "quoted" && firstAttr.opening_quote !== undefined &&
    directory.every((e) => e.attribution?.status === "quoted" &&
      e.attribution.opening_quote !== undefined && e.attribution.recorded_role === firstAttr.recorded_role);
  return {
    ...(uniformProducer === undefined ? {} : { uniformProducer }),
    ...(canHoistOpening ? { uniformOpening: { recorded_role: firstAttr.recorded_role } } : {})
  };
}

function formatAttributionStatus(status: "quoted" | "unavailable", recordedRole?: string): string {
  return recordedRole === undefined ? status : `${status}(${headerToken(recordedRole)})`;
}

function appendDirectoryLines(lines: PassageLines, entry: PassageDirectoryEntry, hoisting: DirectoryHoisting, compact: boolean): void {
  const parts = [
    `DIR ${entry.label}`,
    `date=${entry.date === null ? "unknown" : headerToken(entry.date)}`,
    ...(hoisting.uniformProducer === undefined ? [`derived:${entry.producer}`] : []),
    `in_pool=${String(entry.in_pool)}`,
    ...continuityParts(entry.continuity, compact)
  ];
  if (hoisting.uniformOpening === undefined && entry.attribution !== undefined) {
    parts.push(`attribution=${formatAttributionStatus(entry.attribution.status, entry.attribution.recorded_role)}`);
  }
  const openingQuote = entry.attribution?.opening_quote;
  const quotedOpening = openingQuote === undefined ? undefined : quotePassageText(openingQuote);
  const elideDuplicateLine = compact && entry.producer === "first-message" && entry.attribution?.status === "quoted" &&
    openingQuote !== undefined && quotedOpening !== undefined && !LINE_BREAK_RE.test(entry.line) &&
    entry.line === openingQuote && utf8ByteLength(`\n  > ${quotedOpening}`) > utf8ByteLength(" | line=opening");
  if (elideDuplicateLine) parts.push("line=opening");
  lines.push(`[${parts.join(" | ")}]`);
  if (quotedOpening !== undefined) lines.push(`  | ${quotedOpening}`);
  if (!elideDuplicateLine) {
    for (const line of textLines(entry.line)) appendQuotedLine(lines, "  > ", line);
  }
}

function coverageParts(coverage: PassageCoverage, isRecallPage: boolean): string[] {
  const bytesLabel = coverage.covered_intervals.length > 0
    ? `bytes ${coverage.covered_intervals.map((iv) => `${iv.start_byte}..${iv.end_byte}`).join(",")}`
    : coverage.requested_offset !== undefined ? `bytes ${coverage.requested_offset}..${coverage.requested_offset}` : "bytes none";
  const parts = [bytesLabel, `extent=${coverage.retained_extent}`];
  if (coverage.original_fidelity !== "original_body") parts.push(`fidelity=${coverage.original_fidelity}`);
  if (isRecallPage && coverage.more_before === false && coverage.more_after === false && coverage.next_offset === null) {
    parts.push("retained_complete");
  } else {
    parts.push(
      `more_before=${String(coverage.more_before)}`,
      `more_after=${String(coverage.more_after)}`,
      `next_offset=${coverage.next_offset === null ? "null" : String(coverage.next_offset)}`
    );
  }
  return parts;
}

function continuityParts(continuity: PassageContinuity | undefined, isRecallPage: boolean): string[] {
  if (continuity === undefined) return [];
  const parts: string[] = [];
  if (continuity.session_alias !== undefined) parts.push(`session=${headerToken(continuity.session_alias)}`);
  const mergePrev = isRecallPage && continuity.prev_label !== undefined && continuity.has_prev_turn === true;
  const mergeNext = isRecallPage && continuity.next_label !== undefined && continuity.has_next_turn === true;
  if (mergePrev) parts.push(`prev_turn=${continuity.prev_label}`);
  else if (continuity.prev_label !== undefined) parts.push(`prev=${continuity.prev_label}`);
  if (mergeNext) parts.push(`next_turn=${continuity.next_label}`);
  else if (continuity.next_label !== undefined) parts.push(`next=${continuity.next_label}`);
  if (!mergePrev && continuity.has_prev_turn !== undefined) parts.push(`has_prev=${String(continuity.has_prev_turn)}`);
  if (!mergeNext && continuity.has_next_turn !== undefined) parts.push(`has_next=${String(continuity.has_next_turn)}`);
  return parts;
}

function formatDisclosedTime(time: PassageSourceItem["source_time"]): string {
  if (time === undefined) return "undisclosed";
  return time.kind === "known" ? headerToken(time.at) : `unknown:${time.reason}`;
}
