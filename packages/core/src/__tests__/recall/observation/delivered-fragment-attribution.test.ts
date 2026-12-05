import { expect, it } from "vitest";
import { resolveDeliveredFragmentAttribution } from "../../../index.js";

it.each([
  ["User: Caroline: I went hiking.", { speaker: "Caroline", recorded_role: "user" }],
  ["User: Caroline: I went hiking.\r\nUser: Caroline: It rained.", { speaker: "Caroline", recorded_role: "user" }],
  ["Caroline: I went hiking.", { speaker: "Caroline" }],
  ["Note: summary\nCaroline: I went hiking.", undefined],
  ["Opening narration.\nUser: Caroline: I went hiking.", undefined],
  ["\nBob: hello.", undefined],
  ["User: Caroline: Hello.\nAssistant: Caroline: Hello again.", { speaker: "Caroline" }],
  ["User: I went hiking.", undefined],
  ["User: I went hiking.\nAssistant: Where?", undefined],
  ["User: Caroline: I went hiking.\nAssistant: Where?", undefined],
  ["User: Caroline:\nAssistant: Where?", undefined],
  ["Caroline: I went hiking.\nMelanie: Where?", undefined],
  ["User: Caroline: I went hiking.\nMelanie: Where?", undefined],
  ["User: http://example.com has details", undefined],
  ["Time: yesterday\nNote: I went hiking.", undefined]
] as const)("resolves only a uniform named speaker in %j", (text, attribution) => {
  expect(resolveDeliveredFragmentAttribution(text, 0)).toEqual(attribution);
});

it("does not treat a quote at a nonzero slice offset as the opening speaker", () => {
  const prefix = "User: Alice: I quoted ";
  expect(resolveDeliveredFragmentAttribution(prefix + "Bob: hello.", 0))
    .toEqual({ speaker: "Alice", recorded_role: "user" });
  expect(resolveDeliveredFragmentAttribution("Bob: hello.", Buffer.byteLength(prefix))).toBeUndefined();
});
