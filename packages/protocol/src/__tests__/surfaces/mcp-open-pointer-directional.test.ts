import { expect, it } from "vitest";
import { SoulOpenPointerRequestSchema, soulToolJsonSchemas } from "../../surfaces/mcp-types.js";

const address = { delivery_id: "delivery-1", label: "R01" };

it.each([{ adjacent_before: 4 }, { adjacent_after: 4 }, { adjacent_before: 1, adjacent_after: 3 },
  { adjacent_before: 0, adjacent_after: 0 }, { adjacent_turns: 2 }])("accepts bounded adjacency %j", (args) => {
  expect(SoulOpenPointerRequestSchema.parse({ ...address, ...args })).toEqual({ ...address, ...args });
});

it.each([
  [{ ...address, adjacent_before: 2, adjacent_after: 3 }, "adjacent_after", "adjacent_before + adjacent_after cannot exceed 4"],
  [{ ...address, adjacent_turns: 0, adjacent_before: 0 }, "adjacent_turns", "adjacent_turns cannot be combined with adjacent_before or adjacent_after"],
  [{ object_id: "mem-1", adjacent_before: 0 }, "adjacent_before", "adjacent_before requires source_target or (delivery_id and label)"],
  [{ object_id: "mem-1", adjacent_after: 1 }, "adjacent_after", "adjacent_after requires source_target or (delivery_id and label)"]
] as const)("rejects invalid adjacency %j at %s", (args, field, message) => {
  const parsed = SoulOpenPointerRequestSchema.safeParse(args);
  expect(parsed.error?.issues).toContainEqual(expect.objectContaining({ path: [field], message }));
});

it("publishes optional integer counts and rejects values outside the bounds", () => {
  const schema = soulToolJsonSchemas["soul.open_pointer"];
  for (const field of ["adjacent_before", "adjacent_after"] as const) {
    expect(schema.properties).toHaveProperty(field, expect.objectContaining({ type: "integer", minimum: 0, maximum: 4 }));
    expect(schema.required ?? []).not.toContain(field);
    for (const value of [-1, 1.5, 5]) {
      expect(SoulOpenPointerRequestSchema.safeParse({ ...address, [field]: value }).success).toBe(false);
    }
  }
});

it.each([1, 6_144])("accepts byte windows with explicit budget %d", (byte_budget) => {
  const args = { ...address, start_offset: 0, adjacent_window: "byte_budget", byte_budget };
  expect(SoulOpenPointerRequestSchema.parse(args)).toEqual(args);
  expect(SoulOpenPointerRequestSchema.parse({ ...address, byte_budget: 65_536, adjacent_turns: 2 })).toMatchObject({
    byte_budget: 65_536, adjacent_turns: 2
  });
  expect(soulToolJsonSchemas["soul.open_pointer"].properties).toHaveProperty("adjacent_window",
    expect.objectContaining({ enum: ["byte_budget"] }));
});

it.each([
  [{ object_id: "object", byte_budget: 1 }, "adjacent_window"],
  [{ ...address, byte_budget: 1, adjacent_turns: 0 }, "adjacent_turns"],
  [{ ...address, byte_budget: 1, adjacent_before: 0 }, "adjacent_before"],
  [{ ...address, byte_budget: 1, adjacent_after: 0 }, "adjacent_after"],
  [{ ...address, byte_budget: 1, start_offset: 1 }, "start_offset"],
  [address, "byte_budget"],
  [{ ...address, byte_budget: 6_145 }, "byte_budget"],
  [{ ...address, byte_budget: 0 }, "byte_budget"]
] as const)("rejects invalid byte windows %j at %s", (args, field) => {
  const parsed = SoulOpenPointerRequestSchema.safeParse({ ...args, adjacent_window: "byte_budget" });
  expect(parsed.error?.issues).toContainEqual(expect.objectContaining({ path: [field] }));
});
