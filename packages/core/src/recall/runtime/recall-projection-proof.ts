import type {
  ProjectPassageRecallOptions, SoulMemorySearchResponseWire, SoulRecallPassageResponse, SourceSemanticResourceLedger, TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import { sameRecallProjectionData as sameProjectionData } from "@do-soul/alaya-protocol";
import { RecallEnvelopeFraming } from "./recall-envelope-framing.js";

type PassageOptions = Omit<ProjectPassageRecallOptions, "issueFragmentSpans" | "resolveFragmentAttribution">;
type ProjectionProof = Readonly<{
  wire: SoulMemorySearchResponseWire;
  options: PassageOptions;
  issue: ProjectPassageRecallOptions["issueFragmentSpans"];
  resolveAttribution?: ProjectPassageRecallOptions["resolveFragmentAttribution"];
  base?: SoulRecallPassageResponse;
}>;

const sealedWires = new WeakSet<SoulMemorySearchResponseWire>();
const passageProofs = new WeakMap<SoulRecallPassageResponse, ProjectionProof>();

/** Seal the schema-owned containers. Borrowed strings need no clone or freeze. */
export function sealRecallWire(wire: SoulMemorySearchResponseWire, meter: SourceSemanticResourceLedger): SoulMemorySearchResponseWire {
  freezeProjection(wire, new RecallEnvelopeFraming(meter));
  sealedWires.add(wire);
  return wire;
}

export function canAttestRecallPassage(wire: SoulMemorySearchResponseWire): boolean {
  return sealedWires.has(wire);
}

export function hasSealedRecallPassage(value: Record<string, unknown>): boolean {
  return passageProofs.has(value as SoulRecallPassageResponse);
}

export function sealRecallPassageReceipt(receipt: TaskDeliveryReceipt, meter: SourceSemanticResourceLedger): void {
  freezeProjection(receipt, new RecallEnvelopeFraming(meter));
}

export function recallWireWithoutDirectory(wire: SoulMemorySearchResponseWire, meter: SourceSemanticResourceLedger): SoulMemorySearchResponseWire {
  if (wire.member_index === undefined) return wire;
  meter.charge(1, 160, "recall wire directory omission");
  const { member_index: _directory, ...rest } = wire;
  const clipped = Object.freeze(rest);
  if (sealedWires.has(wire)) sealedWires.add(clipped);
  return clipped;
}

export function attestRecallPassage(
  passage: SoulRecallPassageResponse, proof: ProjectionProof, meter: SourceSemanticResourceLedger
): void {
  if (!sealedWires.has(proof.wire)) return;
  meter.charge(1, 88, "recall passage projection proof");
  const framing = new RecallEnvelopeFraming(meter);
  if (proof.base === undefined) freezeProjection(passage, framing);
  else {
    // The unchanged subtrees are frozen by the base proof, so only the overlay
    // paths can introduce mutable descendants.
    for (const [offset, item] of passage.items.entries()) {
      if (item !== proof.base.items[offset] && item.kind === "source_passage") {
        const baseItem = proof.base.items[offset];
        if (baseItem?.kind !== "source_passage") throw new TypeError("Unexpected passage span overlay");
        framing.scan(16 + item.fragments.length * 8);
        for (const [index, fragment] of item.fragments.entries()) {
          if (fragment !== baseItem.fragments[index]) freezeProjection(fragment, framing);
        }
      }
    }
  }
  passageProofs.set(passage, proof);
}

export function matchingRecallPassageProof(
  passage: SoulRecallPassageResponse, wire: SoulMemorySearchResponseWire, options: ProjectPassageRecallOptions | undefined,
  meter: SourceSemanticResourceLedger
): ProjectionProof | undefined {
  const proof = passageProofs.get(passage);
  if (proof?.wire !== wire || proof.issue !== options?.issueFragmentSpans ||
      proof.resolveAttribution !== options?.resolveFragmentAttribution) return undefined;
  const { issueFragmentSpans: _issue, resolveFragmentAttribution: _attribution, ...data } = options ?? {};
  return sameRecallProjectionData(proof.options, data, new RecallEnvelopeFraming(meter)) ? proof : undefined;
}

function freezeProjection(value: unknown, framing: RecallEnvelopeFraming): void {
  framing.scan(8);
  if (value === null || typeof value !== "object") return;
  for (const key in value) {
    framing.scan(8);
    if (Object.hasOwn(value, key)) freezeProjection((value as Record<string, unknown>)[key], framing);
  }
  Object.freeze(value);
}

/** Property order and undefined object properties have no public JSON meaning. */
export function sameRecallProjectionData(left: unknown, right: unknown, framing: RecallEnvelopeFraming): boolean {
  return sameProjectionData(left, right, units => framing.scan(units));
}
