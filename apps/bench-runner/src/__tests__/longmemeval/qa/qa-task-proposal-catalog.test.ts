import { expect, it, vi } from "vitest";
import { CallerTaskContractInputSchema } from "@do-soul/alaya-protocol";
import { collectPublicQaEvidence } from "../../../runs/qa/qa-public-recall.js";
import { buildQaTaskProposals } from "../../../runs/qa/qa-task-evidence-proposals.js";

const contract = CallerTaskContractInputSchema.parse({ objective: { kind: "open_qa" } });
const questionDate = "2026-09-18T00:00:00Z";
const account = "I borrowed $400,000 from Wells Fargo for the house.";
const dessert = "I made vegan ice cream last Friday.";
const dance = "We performed the Hoop Dance at the fair.";
const title = "Dune";
const accepted = "Yep";

function passageLines(lines: readonly string[], pin: string, label: string, time?: string) {
  const text = lines.join("\n");
  const issued = (part: string, start: number, ordinal: number, kind: "exposure" | "sentence" | "clause") => ({
    span_id: `sp_${pin}_S${ordinal}`, kind, text: part, rel_start: start, abs_start: start,
    rel_end: start + Buffer.byteLength(part), abs_end: start + Buffer.byteLength(part)
  });
  let start = 0;
  const sentences = lines.map((line, index) => {
    const row = issued(line, start, index + 2, "sentence");
    start = row.abs_end + 1;
    return row;
  });
  const spans = [issued(text, 0, 1, "exposure"), ...sentences];
  if (time !== undefined) spans.push(issued(time, Buffer.byteLength(text.slice(0, text.indexOf(time))), spans.length + 1, "clause"));
  return { delivery_id: "delivery", label, fragments: [{ start_byte: 0, end_byte: Buffer.byteLength(text), text, issued_spans: spans }] };
}

function promptRows(prompt: string): { row: string; slice: number; text: string; context_only?: boolean }[] {
  return prompt.split("Span table:\n")[1]!.split("\n").map((line) => JSON.parse(line));
}

it("prioritizes event sentences, preserves an accepted operand and reserves the same-slice time row", async () => {
  const noise = ["User", "Assistant", "1", "2.", "[image", "Joanna:", "Yep", "St", "Thanks", "Also", "However"];
  // The irrelevant sentences create more pressure than either catalog limit.
  const extras = Array.from({ length: 160 }, (_, i) => `Incidental commentary continues at item ${i} with additional detail.`);
  const a = passageLines([accepted, ...Array.from({ length: 11 }, () => noise).flat(), ...extras, account, dessert, dance, title],
    "aaaaaaaaaaaaaaaa", "R01", "last Friday");
  const b = passageLines(["Fahrenheit 451", ...noise], "bbbbbbbbbbbbbbbb", "R02");
  const { passages } = collectPublicQaEvidence({ items: [a, b] });
  const chat = vi.fn(async (_system: string, prompt: string, _options?: { maxOutputTokens: number }) => {
    const rows = promptRows(prompt);
    const table = prompt.split("Span table:\n")[1]!;
    expect(rows.length).toBeLessThanOrEqual(120);
    expect(table.length).toBeLessThanOrEqual(18_000);
    expect(rows[0]!.text).toBe(accepted);
    expect(rows.slice(1).filter(({ text }) => noise.includes(text))).toEqual([]);
    expect(rows.slice(0, 12).map(({ text }) => text)).toEqual(
      expect.arrayContaining([account, dessert, dance, title, "last Friday", "Fahrenheit 451"]));
    expect(rows.find(({ text }) => text === dessert)?.slice).toBe(rows.find(({ text }) => text === "last Friday")?.slice);
    return '{"observations":[]}';
  });
  await buildQaTaskProposals({ contract, questionDate, question: "Which dance and ice cream did we make, and how much from Wells Fargo?",
    delivered: passages, chat, operandSpanIds: ["sp_aaaaaaaaaaaaaaaa_S2"] });
  expect(chat).toHaveBeenCalledWith(expect.stringContaining("complete event- or fact-bearing sentence or clause"),
    expect.any(String), { maxOutputTokens: 1600 });
});

it("recovers eight fully emitted, schema-valid proposals and ignores the unfinished ninth", async () => {
  const { passages } = collectPublicQaEvidence({ items: [passageLines([account], "aaaaaaaaaaaaaaaa", "R01")] });
  const result = await buildQaTaskProposals({ contract, questionDate, question: "Which bank?",
    delivered: passages, chat: async (_system, prompt) => {
      const row = promptRows(prompt)[0]!;
      const object = JSON.stringify({
        mention_row: row.row, subject_match: "true", category_match: "true", realization_state: "realized_current",
        canonical_key: "Wells Fargo", bindings: { note: 'a "quoted" } label' }
      });
      return `\`\`\`json\n{"equality_proposals":[],"observations":[${Array(8).fill(object).join(",")},{"mention_row":"${row.row}","bindings":{"note":"unfin`;
    }
  });
  expect(result.proposals.map(({ observation_id }) => observation_id)).toEqual(Array.from({ length: 8 }, (_, i) => `obs-${i + 1}`));
  expect(result.replyDiagnostic).toEqual({ reason: "truncated_proposal_reply", recovered_proposals: 8 });
  expect(result.equality).toEqual([]);
});

it("keeps a standalone numeric answer and filters numbered list markers with sibling ordinals", async () => {
  const direct = passageLines(["42."], "aaaaaaaaaaaaaaaa", "R01");
  direct.fragments[0]!.issued_spans.length = 1;
  const list = passageLines(["1.", "Read the notice.", "2.", "Call the clinic.", "3.", "Bring the form."], "bbbbbbbbbbbbbbbb", "R02");
  const { passages } = collectPublicQaEvidence({ items: [direct, list] });
  const chat = vi.fn(async (_system: string, prompt: string) => {
    const rows = promptRows(prompt);
    expect(rows.map(({ text }) => text)).toEqual(expect.arrayContaining(["42.", "Read the notice.", "Call the clinic.", "Bring the form."]));
    expect(rows.some(({ text }) => /^[123]\.$/u.test(text))).toBe(false);
    return JSON.stringify({ observations: [{
      mention_row: rows.find(({ text }) => text === "42.")!.row, subject_match: "true", category_match: "true",
      realization_state: "realized_current", value_quote: "42", measure: { value: 42, unit: "items", quantity_kind: "extensive" }
    }] });
  });
  const result = await buildQaTaskProposals({ contract, questionDate, question: "How many items?", delivered: passages, chat });
  expect(chat).toHaveBeenCalledTimes(1);
  expect(result.proposals).toMatchObject([{ value_quote: "42", measure: { value: 42 } }]);
});

it("validates each completed array element when the subsequent equality array is truncated", async () => {
  const { passages } = collectPublicQaEvidence({ items: [passageLines(["Dune"], "aaaaaaaaaaaaaaaa", "R01")] });
  const result = await buildQaTaskProposals({ contract, questionDate, question: "Which book?", delivered: passages,
    chat: async (_system, prompt) => {
      const mention = promptRows(prompt).find(({ text }) => text === "Dune")!;
      const proposal = JSON.stringify({ mention_row: mention.row, canonical_key: "Dune",
        subject_match: "true", category_match: "true", realization_state: "realized_historical" });
      return `{"observations":[${proposal},null],"equality_proposals":[`;
    }
  });
  expect(result.proposals).toMatchObject([{ canonical_key: "Dune" }]);
  expect(result).toMatchObject({ rejectedBeforeTransport: 1, droppedInvalidRows: 1 });
  expect(result.replyDiagnostic).toEqual({ reason: "truncated_proposal_reply", recovered_proposals: 1 });
  expect(result.equality).toEqual([]);
});
