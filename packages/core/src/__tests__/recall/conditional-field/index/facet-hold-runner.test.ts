import { explicitRelationProposal } from "../reference/explicit-relation.fixture.js";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryDimension, type Continuation, type InformationIndex, type RequestBudget } from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "@do-soul/alaya-storage";
import { CoreError } from "../../../../shared/errors.js";
import {
  runConditionalFieldRecallWithReceipt,
  toSourceObserverRow,
  type ObserverReaders
} from "../../../../recall/recall-service.js";
import { FAR_FUTURE_EXPIRY, SNAPSHOT_ID, defaultBudget } from "../reference/deployment.fixture.js";
import { WS, openSourceSlice } from "../vertical/source-slice.js";

const databases = new Set<StorageDatabase>();
afterEach(() => { for (const database of databases) database.close(); databases.clear(); });

const QUERY = "find observed_log from x to y";
const CLOCK = "2026-09-07T00:00:00.000Z";

describe("runner facet hold does not trap a truncated-open index", () => {
  it("recovers every member from retained facet preparation after a framing work refusal", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    const ids = await plantHub(slice, 24);
    const readers = readersFor(slice);
    // A wide page on a small work allowance can advance preparation before
    // there is enough work to frame the membership.
    const starved = defaultBudget({
      memory_bytes: 10_000_000,
      work_units: 64,
      finalization_reserve: 6,
      min_envelope: 0,
      page_budget: 800
    });
    const first = recall(readers, starved);
    expect(first.index.entries).toEqual([]);
    expect(first.index.representation.page_budget).toBe(0);
    expect(first.index.completeness.transport).toBe("interrupted");
    expect(first.index.continuation).not.toBeNull();

    const starvedPages = [first.index];
    let refusal: CoreError | undefined;
    for (let attempt = 0; attempt < 64; attempt += 1) {
      const token = starvedPages.at(-1)!.continuation;
      expect(token).not.toBeNull();
      try {
        starvedPages.push(recall(readers, starved, token).index);
      } catch (error) {
        if (!(error instanceof CoreError)) throw error;
        refusal = error;
        break;
      }
    }
    expect(refusal).toMatchObject({ code: "CONFLICT", details: {
      outcome: "resource_exhausted", resource: "framing_work"
    } });

    const ample = defaultBudget({
      memory_bytes: 10_000_000,
      work_units: 400,
      finalization_reserve: 40,
      min_envelope: 1,
      page_budget: 4
    });
    const seed = starvedPages.at(-1)!;
    expect(seed.continuation).not.toBeNull();
    const recovery = recall(readers, ample, seed.continuation).index;
    const recovered = collect(readers, ample, 40, recovery);
    expect(recovered.at(-1)!.continuation).toBeNull();
    const members = [...starvedPages, ...recovered].flatMap(page => page.entries.map(entry => entry.object_id));
    expect(members.sort()).toEqual(ids.slice(1).sort());
  });
});

function recall(readers: ObserverReaders, budget: RequestBudget, continuation: Continuation | null = null) {
  return runConditionalFieldRecallWithReceipt({
    workspace_id: WS,
    query_text: QUERY, interpretation_proposal: explicitRelationProposal(QUERY),
    budget,
    result_kind_view: "memory_only",
    snapshot_id: SNAPSHOT_ID,
    interpretation_clock: CLOCK,
    as_of: CLOCK,
    expires_at: FAR_FUTURE_EXPIRY,
    readers,
    continuation,
    authorized_scopes: null
  });
}

function collect(
  readers: ObserverReaders,
  budget: RequestBudget,
  maximum: number,
  first: InformationIndex
): InformationIndex[] {
  const pages = [first];
  let continuation = first.continuation;
  for (let attempt = 0; attempt < maximum && continuation !== null; attempt += 1) {
    const next = recall(readers, budget, continuation);
    pages.push(next.index);
    continuation = next.index.continuation;
  }
  return pages;
}

function readersFor(slice: Awaited<ReturnType<typeof openSourceSlice>>): ObserverReaders {
  const kindsSql = slice.database.connection.prepare(
    `SELECT DISTINCT relation_kind AS kind FROM relation_assertions
     WHERE workspace_id = ?
       AND (? IS NULL OR lower(json_extract(anchors_json, '$.source_anchor.object_id')) = ?)`
  );
  return {
    lexical: (input) => slice.memoryReader.lexical(
      input.workspaceId, input.query, input.limit, input.nativeLimit, input.afterObjectId
    ),
    source: (input) => {
      const page = slice.memoryReader.source(input.workspaceId, input.objectId);
      return { ...page, row: page.row === null ? null : toSourceObserverRow(page.row) };
    },
    relation: (input) => slice.relationReader.read(
      input.workspaceId, input.subject, input.predicate, input.limit, input.nativeLimit,
      input.afterAssertionId
    ),
    relationKinds: (input) => {
      const subject = input.subject === null ? null : input.subject.toLowerCase();
      return (kindsSql.all(input.workspaceId, subject, subject) as { readonly kind: string }[])
        .map((row) => row.kind);
    },
    snapshotPin: (workspaceId) => slice.indexProjection.observablePin(workspaceId)
  };
}

async function plantHub(slice: Awaited<ReturnType<typeof openSourceSlice>>, spokes: number): Promise<string[]> {
  const hub = mem(200);
  await slice.writeMemory(hub, QUERY, MemoryDimension.FACT);
  const ids = [hub];
  for (let index = 1; index <= spokes; index += 1) {
    const id = mem(200 + index);
    ids.push(id);
    await slice.writeMemory(id, `hub spoke ${index}`, MemoryDimension.FACT);
    await slice.admitRelation({
      evidenceId: ev(200 + index),
      assertionId: `observation-${200 + index}`,
      sourceId: hub,
      targetId: id,
      resultObjectId: id,
      relationKind: "observed_log",
      validity: { kind: "open", valid_from: "2026-01-01T00:00:00.000Z" },
      gist: "stored observation proof"
    });
  }
  return ids;
}

function mem(n: number): string {
  return `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;
}

function ev(n: number): string {
  return `bbbbbbbb-bbbb-4bbb-8bbb-${String(n).padStart(12, "0")}`;
}
