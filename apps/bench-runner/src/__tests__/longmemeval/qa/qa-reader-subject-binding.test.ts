import { expect, it } from "vitest";
import { extractReaderFinalAnswer } from "../../../runs/qa/qa-reader-ledger.js";

const abstention = "The provided memories do not contain enough information to answer this question.";
const legacyAnswer = "The provider serves the residents.";
const targetSubject = "Melanie";

function reader(queried_person: string, attested_holders: string[], final_answer = legacyAnswer, extras: Record<string, unknown> = {}) {
  return JSON.stringify({
    premise_check: { queried_person, attested_holders, status: "supported" },
    must_abstain: false, final_answer, ...extras
  });
}

it.each(["Melanie", "user", "Caroline"])("uses the Planner subject when the Reader called the queried person %s", (queried) => {
  const raw = reader(queried, ["Caroline"]);
  expect(extractReaderFinalAnswer(raw)).toBe(legacyAnswer);
  expect(extractReaderFinalAnswer(raw, undefined, { targetSubject })).toBe(abstention);
});

it("uses the Core mismatch receipt when the Reader supplies no attested holders and substitutes the queried person", () => {
  expect(extractReaderFinalAnswer(reader("Caroline", []), undefined, { targetSubject, subjectMismatchOnly: true })).toBe(abstention);
  expect(extractReaderFinalAnswer(reader("Melanie", []), undefined, { targetSubject, subjectMismatchOnly: true })).toBe(legacyAnswer);
  expect(extractReaderFinalAnswer(reader("Caroline", []), undefined, { targetSubject })).toBe(legacyAnswer);
});

it.each([
  ["existing abstention", reader("Melanie", ["Caroline"], "", { must_abstain: true }), "Melanie", abstention],
  ["event directly attested", reader("Melanie", ["Melanie"], "May 25."), "Melanie", "May 25."],
  ["relationship directly attested", reader("Melanie", ["Melanie"], "Former coworkers."), "Melanie", "Former coworkers."],
  ["third-party report", reader("Melanie", ["Caroline", "Melanie"], "She completed the course."), "Melanie", "She completed the course."],
  ["first-person count", reader("user", ["Caroline"], "2"), "user", "2"],
  ["first-person approximate update", reader("user", ["user"], "Close to 900."), "user", "Close to 900."],
  ["accent and possessive", reader("Elodie", ["ÉLODIE’S"], "A violin."), " Élodie ", "A violin."],
  ["contract-normalized full name", reader("Riley Tan", ["Riley Tan"], "An oud."), "riley-tan", "An oud."],
  ["non-Latin holder", reader("林", ["林"], "昨天。"), "林", "昨天。"]
])("preserves the answer for %s even with a Core mismatch flag", (_, raw, target, answer) => {
  expect(extractReaderFinalAnswer(raw, undefined, { targetSubject: target, subjectMismatchOnly: true })).toBe(answer);
});

it("permits a matching holder citation only when the full verbatim quote is exposed", () => {
  const quote = "Melanie booked the visit.";
  const raw = reader("Caroline", ["Caroline"], "A visit.", { cited_items: [{ item: "visit", holder: "Melanie", quote }] });
  const options = { targetSubject, subjectMismatchOnly: true };
  expect(extractReaderFinalAnswer(raw, undefined, { ...options, deliveredTexts: [`Caroline: ${quote}`] })).toBe("A visit.");
  expect(extractReaderFinalAnswer(raw, undefined, { ...options, deliveredTexts: ["Caroline mentioned a visit."] })).toBe(abstention);
});
