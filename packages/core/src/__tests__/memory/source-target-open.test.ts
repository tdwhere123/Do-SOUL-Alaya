import { expect, it, vi } from "vitest";
import { openWorkspaceSourceTarget, type SourceTargetOpenPort } from "../../memory/source-target-open.js";

const clock = "2026-09-10T00:00:00.000Z";
const sourceTarget = {
  root_kind: "source_record" as const,
  root_id: "anchor",
  source_version: "1",
  content_digest: `sha256:${"a".repeat(64)}`,
  evidence_object_id: null
};

function fixture() {
  const open = vi.fn<NonNullable<SourceTargetOpenPort["openCurrentSourceTarget"]>>(() => ({
    status: "ok",
    row: {
      kind: "source_record", workspace_id: "workspace-1", root_id: sourceTarget.root_id,
      revision: sourceTarget.source_version, digest: sourceTarget.content_digest, evidence_object_id: null,
      event_time: clock, content: "界", content_start: 0, content_end: 3, content_complete: true,
      original_complete: true, retained_extent: "body", scope_class: "project"
    }
  }));
  const adjacent = vi.fn<NonNullable<SourceTargetOpenPort["readAdjacentSourceTargets"]>>(() => []);
  const reader = { openCurrentSourceTarget: open, readAdjacentSourceTargets: adjacent, isCurrentTarget: () => true };
  return { open, adjacent, input: { reader, workspaceId: "workspace-1", sourceTarget, evaluatedAsOf: clock } };
}

it("resolves an omitted side to zero and passes only the primary's leftover bytes", async () => {
  const { input, adjacent } = fixture();
  await openWorkspaceSourceTarget({ ...input, byteBudget: 11, adjacentBefore: 4 });
  expect(adjacent).toHaveBeenCalledExactlyOnceWith({
    workspaceId: "workspace-1", rootId: "anchor", asOf: clock, remainingByteBudget: 8,
    anchorScopeClass: "project", beforeSteps: 4, afterSteps: 0
  });
});

it("keeps the legacy reader call symmetric and skips adjacency when the anchor consumes the budget", async () => {
  const { input, adjacent } = fixture();
  await openWorkspaceSourceTarget({ ...input, byteBudget: 3, adjacentAfter: 4 });
  expect(adjacent).not.toHaveBeenCalled();
  await openWorkspaceSourceTarget({ ...input, byteBudget: 11, adjacentTurns: 2 });
  expect(adjacent).toHaveBeenCalledExactlyOnceWith({
    workspaceId: "workspace-1", rootId: "anchor", asOf: clock, remainingByteBudget: 8,
    anchorScopeClass: "project", steps: 2
  });
});

it.each([{ adjacentBefore: NaN }, { adjacentAfter: 5 }, { adjacentBefore: 2, adjacentAfter: 3 },
  { adjacentTurns: 0, adjacentAfter: 4 }])("rejects %j before opening the primary", async (args) => {
  const { input, open, adjacent } = fixture();
  await expect(openWorkspaceSourceTarget({ ...input, ...args })).rejects.toMatchObject({ code: "VALIDATION" });
  expect(open).not.toHaveBeenCalled();
  expect(adjacent).not.toHaveBeenCalled();
});

it("shares the native allowance with the anchor and surfaces resource interruption", async () => {
  const { input, open, adjacent } = fixture();
  const initial = open.getMockImplementation()!;
  open.mockImplementation((...args) => {
    args[4]?.({ nativeVisits: 7, bytesRead: 409, rowVisits: 1 });
    return initial(...args);
  });
  adjacent.mockImplementation(({ allowance, remainingByteBudget, adjacentWindow, onResourceLimited }) => {
    expect(allowance).toEqual({ workLimit: 43, nativeByteLimit: 65_127 });
    expect(remainingByteBudget).toBe(8);
    expect(adjacentWindow).toBe("byte_budget");
    onResourceLimited?.();
    return [];
  });
  await expect(openWorkspaceSourceTarget({ ...input, byteBudget: 11, adjacentWindow: "byte_budget",
    allowance: { workLimit: 50, nativeByteLimit: 65_536 } })).rejects.toMatchObject({ code: "RESOURCE_EXHAUSTED" });
});
