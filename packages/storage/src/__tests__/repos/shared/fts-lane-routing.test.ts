import { afterEach, describe, expect, it, vi } from "vitest";
import {
  __resetCjkSegmentationStateForTests,
  __setCjkSegmentationLoaderForTests,
  readCjkSegmentationStatus,
  warmCjkSegmentation
} from "@do-soul/alaya-cjk-segmentation";
import {
  buildAnchorScopedFtsMatch,
  buildFtsMatchExpression,
  buildWorkspaceFtsScopeMatch,
  buildWorkspaceScopedFtsMatch,
  queryFtsLaneRows,
  tokenizeFtsQuery as tokenizeLaneQuery
} from "../../../repos/shared/fts-lane-routing.js";
import { tokenizeFtsQuery as tokenizeKeywordQuery } from "../../../repos/memory-entry/reads/keyword-search.js";

afterEach(() => {
  __resetCjkSegmentationStateForTests();
  vi.restoreAllMocks();
});

describe("buildFtsMatchExpression", () => {
  it("ORs quoted tokens and escapes embedded quotes without double-scoring prefix stems", () => {
    expect(buildFtsMatchExpression(["alpha", "beta"])).toBe('"alpha" OR "beta"');
    expect(buildFtsMatchExpression(['a"b'])).toBe('"a""b"');
  });
});

describe("buildWorkspaceScopedFtsMatch", () => {
  it("scopes content terms to one indexed workspace column", () => {
    expect(buildWorkspaceScopedFtsMatch("workspace-1", ["alpha", "beta"])).toBe(
      'workspace_id:"workspace-1" AND content:("alpha" OR "beta")'
    );
    expect(buildWorkspaceFtsScopeMatch("workspace-1")).toBe('workspace_id:"workspace-1"');
    expect(buildWorkspaceScopedFtsMatch('workspace-"quoted"', ["alpha"])).toBe(
      'workspace_id:"workspace-""quoted""" AND content:("alpha")'
    );
  });
});

describe("buildAnchorScopedFtsMatch", () => {
  it("requires the anchor and keeps all terms for BM25 ranking", () => {
    expect(buildAnchorScopedFtsMatch("ws", ["alpha"], ["beta"])).toBe(
      'workspace_id:"ws" AND content:(("alpha") AND ("alpha" OR "beta"))'
    );
  });

  it("collapses to just the anchor clause when there is no optional term", () => {
    expect(buildAnchorScopedFtsMatch("ws", ["alpha"], [])).toBe(
      'workspace_id:"ws" AND content:(("alpha"))'
    );
  });

  it("returns null when there is no anchor (caller falls back to relaxed)", () => {
    expect(buildAnchorScopedFtsMatch("ws", [], ["beta"])).toBeNull();
    expect(buildAnchorScopedFtsMatch("ws", ["  "], ["beta"])).toBeNull();
  });

  it("dedupes an optional term that repeats an anchor", () => {
    expect(buildAnchorScopedFtsMatch("ws", ["alpha"], ["alpha"])).toBe(
      'workspace_id:"ws" AND content:(("alpha"))'
    );
  });
});

describe("queryFtsLaneRows", () => {
  it("executes a workspace-scoped MATCH and returns raw lane rows", () => {
    const statement = {
      all: vi.fn(() => [
        { object_id: "first", raw_rank: -10 },
        { object_id: "second", raw_rank: -5 }
      ])
    };

    const result = queryFtsLaneRows(statement, "workspace-1", ["alpha"], 2);

    expect(statement.all).toHaveBeenCalledWith(
      "workspace-1",
      'workspace_id:"workspace-1" AND content:("alpha")',
      2
    );
    expect(result).toEqual([
      { object_id: "first", raw_rank: -10 },
      { object_id: "second", raw_rank: -5 }
    ]);
  });
});

describe("FTS token sets across keyword and lane routing", () => {
  it("emits the same tokens for CJK, punctuation, and long-token queries", () => {
    const queries = [
      "hello, world!",
      "我喜欢咖啡",
      "supercalifragilisticexpialidocious punctuation:token"
    ];
    for (const query of queries) {
      expect(tokenizeKeywordQuery(query)).toEqual(tokenizeLaneQuery(query));
    }
  });
});

describe("tokenizeFtsQuery CJK initialization", () => {
  it("keeps default lazy initialization from a cold segmenter", () => {
    vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    let loads = 0;
    __setCjkSegmentationLoaderForTests(() => {
      loads += 1;
      return new Promise(() => undefined);
    });
    expect(readCjkSegmentationStatus()).toBe("uninitialized");
    expect(tokenizeLaneQuery("我喜欢咖啡")).toEqual(["我喜欢咖啡"]);
    expect(readCjkSegmentationStatus()).toBe("loading");
    expect(loads).toBe(1);
  });

  it("suppresses init when initializeCjk is false and still uses a warm segmenter", async () => {
    const emitWarning = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    let loads = 0;
    __setCjkSegmentationLoaderForTests(async () => {
      loads += 1;
      return { cut: () => ["喜欢", "咖啡"] };
    });
    expect(tokenizeLaneQuery("我喜欢咖啡", { initializeCjk: false })).toEqual(["我喜欢咖啡"]);
    expect(readCjkSegmentationStatus()).toBe("uninitialized");
    expect(loads).toBe(0);
    expect(emitWarning).not.toHaveBeenCalled();
    await expect(warmCjkSegmentation()).resolves.toBe(true);
    expect(readCjkSegmentationStatus()).toBe("ready");
    expect(tokenizeLaneQuery("我喜欢咖啡", { initializeCjk: false }))
      .toEqual(["我喜欢咖啡", "喜欢", "咖啡"]);
    expect(readCjkSegmentationStatus()).toBe("ready");
    expect(loads).toBe(1);
  });
});
