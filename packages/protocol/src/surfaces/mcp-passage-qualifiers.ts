import type { StagedWarningArray } from "../governance/staged-warning.js";
import { stableCanonicalStringify } from "../recall/conditional-field/product-identity.js";
import type { SourceDisclosureSemantic } from "../recall/source-disclosure.js";
import type { MemorySearchPageResultWire } from "./mcp-memory-search-types.js";
import {
  type PassageDependencyExposure, type PassageItem, type PassageSharedQualifiers,
  type PassageSourceDisclosure, type PassageSourceItem, type PassageSourceLookupReason
} from "./mcp-passage.js";
import { sameRecallProjectionData } from "./mcp-recall-projection-data.js";

const DISCLOSURE_FIELDS = [
  "material_kind", "source_binding", "source_representation",
  "evaluated_as_of", "validity", "temporal_state", "proof_use"
] as const;

export function hoistSharedQualifiers(items: readonly PassageItem[]): {
  readonly shared_qualifiers?: PassageSharedQualifiers;
  readonly items: readonly PassageItem[];
} {
  const sourceItems = items.filter((item): item is PassageSourceItem => item.kind === "source_passage");
  if (sourceItems.length === 0) return { items };
  const sharedDisclosure = hoistDisclosureFields(sourceItems);
  const sharedDeps = hoistSharedDependencies(sourceItems);
  if (sharedDisclosure === undefined && sharedDeps === undefined) return { items };
  const sharedKeys = new Map<string, string>(
    Object.entries(sharedDisclosure ?? {}).map(([key, value]) => [key, stableCanonicalStringify(value)])
  );
  return {
    shared_qualifiers: {
      ...(sharedDisclosure === undefined ? {} : { source_disclosure: sharedDisclosure }),
      ...(sharedDeps === undefined ? {} : { semantic_dependencies: sharedDeps })
    },
    items: items.map((item) => stripSharedFromItem(item, sharedKeys, sharedDeps))
  };
}

function hoistDisclosureFields(sourceItems: readonly PassageSourceItem[]): PassageSourceDisclosure | undefined {
  const result: Record<string, unknown> = {};
  for (const field of DISCLOSURE_FIELDS) {
    const counts = new Map<string, { readonly value: unknown; count: number }>();
    let presentCount = 0;
    for (const item of sourceItems) {
      const value = item.source_disclosure?.[field];
      if (value === undefined) continue;
      presentCount += 1;
      const key = stableCanonicalStringify(value);
      const existing = counts.get(key);
      if (existing === undefined) counts.set(key, { value, count: 1 });
      else existing.count += 1;
    }
    if (presentCount !== sourceItems.length) continue;
    const winner = pickModalValue(counts, sourceItems.length);
    if (winner !== undefined) result[field] = winner;
  }
  return Object.keys(result).length === 0 ? undefined : (result as PassageSourceDisclosure);
}

function pickModalValue(
  counts: ReadonlyMap<string, { readonly value: unknown; readonly count: number }>,
  total: number
): unknown {
  let best: { readonly value: unknown; readonly count: number } | undefined;
  for (const candidate of counts.values()) {
    if (best === undefined || candidate.count > best.count) best = candidate;
  }
  if (best === undefined) return undefined;
  return total === 1 || (best.count >= 2 && best.count > total / 2) ? best.value : undefined;
}

function hoistSharedDependencies(sourceItems: readonly PassageSourceItem[]): PassageDependencyExposure | undefined {
  const first = sourceItems[0]?.semantic_dependencies;
  if (first === undefined) return undefined;
  return sourceItems.every((item) => sameRecallProjectionData(item.semantic_dependencies, first))
    ? first
    : undefined;
}

function stripSharedFromItem(
  item: PassageItem,
  sharedDisclosureKeys: ReadonlyMap<string, string>,
  sharedDeps: PassageDependencyExposure | undefined
): PassageItem {
  if (item.kind !== "source_passage") return item;
  const nextDisclosure: Record<string, unknown> = {};
  if (item.source_disclosure !== undefined) {
    for (const [key, value] of Object.entries(item.source_disclosure)) {
      if (value !== undefined && sharedDisclosureKeys.get(key) !== stableCanonicalStringify(value)) {
        nextDisclosure[key] = value;
      }
    }
  }
  const { source_disclosure: _d, semantic_dependencies: _s, ...rest } = item;
  const keepDeps = item.semantic_dependencies !== undefined &&
    (sharedDeps === undefined || !sameRecallProjectionData(item.semantic_dependencies, sharedDeps));
  return {
    ...rest,
    ...(Object.keys(nextDisclosure).length === 0 ? {} : { source_disclosure: nextDisclosure as PassageSourceDisclosure }),
    ...(keepDeps ? { semantic_dependencies: item.semantic_dependencies } : {})
  };
}

export function toPassageDisclosure(semantic: SourceDisclosureSemantic): PassageSourceDisclosure {
  const rep = semantic.source_representation;
  const passageRep = rep === undefined
    ? undefined
    : rep.kind === "canonical_projection"
      ? { kind: "canonical_projection" as const, source_record_count: rep.source_record_ids.length }
      : rep;
  return {
    material_kind: semantic.material_kind,
    source_binding: semantic.source_binding,
    ...(passageRep === undefined ? {} : { source_representation: passageRep }),
    evaluated_as_of: semantic.evaluated_as_of,
    validity: semantic.validity,
    temporal_state: semantic.temporal_state,
    proof_use: semantic.proof_use
  };
}

export function sanitizeDependencyExposure(
  exposure: MemorySearchPageResultWire["semantic_dependencies"]
): PassageDependencyExposure | undefined {
  if (exposure === undefined) return undefined;
  const sanitizeRef = (dep: NonNullable<NonNullable<typeof exposure>["prerequisites"][number]["reference"]>) => ({
    occurrence_id: dep.occurrence_id,
    source_id: dep.source_id
  });
  return {
    status: exposure.status,
    roots: exposure.roots.map((root) => ({
      occurrence_id: root.occurrence_id,
      utf8_span: root.utf8_span,
      ...(root.previously_delivered === undefined ? {} : { previously_delivered: root.previously_delivered }),
      ...(root.dependencies === undefined ? {} : { dependencies: root.dependencies.map(sanitizeRef) })
    })),
    prerequisites: exposure.prerequisites.map((prereq) => ({
      ...(prereq.reference === undefined ? {} : { reference: sanitizeRef(prereq.reference) }),
      status: prereq.status,
      ...(prereq.utf8_span === undefined ? {} : { utf8_span: prereq.utf8_span }),
      ...(prereq.content_span === undefined ? {} : { content_span: prereq.content_span }),
      ...(prereq.content === undefined ? {} : { content: prereq.content }),
      ...(prereq.next_offset === undefined ? {} : { next_offset: prereq.next_offset }),
      ...(prereq.dependencies === undefined ? {} : { dependencies: prereq.dependencies.map(sanitizeRef) })
    }))
  };
}

export function sanitizeWarnings(
  warnings: StagedWarningArray | undefined,
  rootId?: string,
  contentDigest?: string,
  workspaceId?: string
): StagedWarningArray | undefined {
  if (warnings === undefined) return undefined;
  return warnings.map((warning) => {
    const targetId = warning.target_object_id;
    const hideTarget = targetId !== undefined && (
      targetId === rootId ||
      targetId === contentDigest ||
      targetId === workspaceId ||
      targetId.startsWith("sha256:")
    );
    if (!hideTarget) return warning;
    const { target_object_id: _omitted, ...rest } = warning;
    return rest;
  });
}

export function sanitizeLookupReason(
  reason: NonNullable<MemorySearchPageResultWire["source_lookup_reasons"]>[number]
): PassageSourceLookupReason {
  return {
    kind: reason.kind,
    predicate_key: reason.predicate_key,
    arguments: reason.arguments,
    qualifiers: reason.qualifiers
  };
}
