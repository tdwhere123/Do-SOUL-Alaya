import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, parse } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveKernelPath } from "../../cli/manifest-qa/held-out.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("resolveKernelPath", () => {
  it("resolves a missing absolute file through an existing parent without inventing a second root", () => {
    const parent = mkdtempSync(join(tmpdir(), "alaya-kernel-path-"));
    roots.push(parent);
    const missing = join(parent, "nested", "file.sqlite");
    const resolved = resolveKernelPath(missing);
    expect(dirname(dirname(resolved))).toBe(realpathSync.native(parent));
    expect(resolved.endsWith(join("nested", "file.sqlite"))).toBe(true);
    expect(parse(resolved).root.toLowerCase()).toBe(parse(missing).root.toLowerCase());
  });
});
