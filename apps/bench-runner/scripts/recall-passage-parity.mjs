import { createHash } from "node:crypto";
import { AlayaError, renderPassageRecallText } from "@do-soul/alaya-protocol";

const sha256 = value => createHash("sha256").update(value).digest("hex");

/** Independent calls mint their own delivery and continuation capabilities. */
function comparablePassage(passage) {
  const continuation = passage.continuation;
  return {
    ...passage,
    delivery_id: "comparison",
    ...(continuation == null ? {} : {
      continuation: {
        ...continuation,
        continuation_id: "comparison",
        expires_at: "1970-01-01T00:00:00.000Z",
        ...(continuation.capability === undefined ? {} : { capability: "0".repeat(64) })
      }
    })
  };
}

function hashesOf(passage, text) {
  return { json_sha256: sha256(JSON.stringify(passage)), text_sha256: sha256(text) };
}

/** Record disclosed passage intervals and both public representations in delivery order. */
export function passageParity(pages) {
  let occupied = 0;
  const intervals = [], comparisonHashes = [];
  const hashes = pages.map(page => {
    const { passage } = page;
    const text = renderPassageRecallText(passage);
    if ("text" in page && page.text !== text) {
      throw new AlayaError("CONFLICT", "public passage parity requires matching JSON and text");
    }
    passage.items.forEach((item, offset) => {
      if (item.kind !== "source_passage") return;
      for (const fragment of item.fragments) {
        intervals.push({ slot_index: occupied + offset, label: item.label ?? null,
          start_byte: fragment.start_byte, end_byte: fragment.end_byte });
      }
    });
    occupied += passage.items.length;
    const comparable = comparablePassage(passage);
    comparisonHashes.push(hashesOf(comparable, renderPassageRecallText(comparable)));
    return hashesOf(passage, text);
  });
  return { passage_intervals: intervals, passage_page_hashes: hashes, passage_comparison_hashes: comparisonHashes };
}
