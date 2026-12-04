import { expect, it } from "vitest";
import { resolveDeliveredFragmentAttribution } from "../../../index.js";

it.each([
  ["User: Caroline: I went hiking.", { speaker: "Caroline", recorded_role: "user" }],
  ["User: Caroline: I went hiking.\r\nUser: Caroline: It rained.", { speaker: "Caroline", recorded_role: "user" }],
  ["Note: summary\nCaroline: I went hiking.", { speaker: "Caroline" }],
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
  expect(resolveDeliveredFragmentAttribution(text)).toEqual(attribution);
});
