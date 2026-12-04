import { expect, it, vi } from "vitest";
import { SourceSemanticResourceExhausted, SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";
import { issueHostSpanCatalog } from "../../../index.js";
import { issuePublicSpansForSlice, verifyCatalogBoundToExposure } from "../../../recall/observation/span-catalog.js";
import { makeExp } from "./task-selector-fixtures.js";

it("refuses a zero allowance before encoding and validates a funded exposure once", () => {
  const exposure = makeExp("source", "前文。Café.");
  const meter = new SourceSemanticResourceLedger({ work_units: 0, memory_bytes: 0 });
  const encode = vi.spyOn(TextEncoder.prototype, "encode");
  try {
    expect(() => issueHostSpanCatalog(exposure, { requested_span_ids: new Set() }, meter)).toThrow(SourceSemanticResourceExhausted);
    expect(encode).not.toHaveBeenCalled();
    const funded = new SourceSemanticResourceLedger({ work_units: 1_000, memory_bytes: 10_000 });
    issueHostSpanCatalog(exposure, { requested_span_ids: new Set(["S1"]) }, funded);
    expect(encode.mock.calls.filter(([text]) => text === exposure.text)).toHaveLength(1);
  } finally { encode.mockRestore(); }
});

it("materializes only requested handles with the same IDs and UTF-8 offsets as public issuance", () => {
  const text = "前文。Café (Madrid), abierto. 東京 １２:３０。";
  const base = makeExp("source", text);
  const exposure = { ...base, start_byte: 27, end_byte: 27 + Buffer.byteLength(text) };
  const options = { pin_span_ids: true };
  const full = issueHostSpanCatalog(exposure, options);
  const publicSpans = issuePublicSpansForSlice({
    workspaceId: exposure.workspace_id, rootId: exposure.root_id, sourceVersion: exposure.source_version,
    contentDigest: exposure.content_digest, startByte: exposure.start_byte, endByte: exposure.end_byte, text
  });
  const selected = [full.spans[2]!, full.spans.at(-1)!];
  const catalog = issueHostSpanCatalog(exposure, { ...options,
    requested_span_ids: new Set([selected[1]!.span_id, selected[0]!.span_id, "sp_1111111111111111_S999"]) });
  expect(catalog.spans).toEqual(selected);
  for (const span of selected) {
    expect(span).toMatchObject(publicSpans.find(({ span_id }) => span_id === span.span_id)!);
  }
  expect(catalog.exposure).toEqual(exposure);
  expect(verifyCatalogBoundToExposure(structuredClone(catalog))).toEqual(catalog);
});

it("releases range planning and byte buffer scratch while retaining the selected rows and enclosing text", () => {
  const exposure = makeExp("dense-source", Array.from({ length: 60 }, (_, i) => `Note ${i}, Café is open.`).join(" "));
  const budget = { work_units: 30_000, memory_bytes: 40_000 };
  const full = issueHostSpanCatalog(exposure, { pin_span_ids: true });
  const requested = { pin_span_ids: true, requested_span_ids: new Set([full.spans.at(-1)!.span_id]) };
  const meter = new SourceSemanticResourceLedger(budget);
  const catalog = issueHostSpanCatalog(exposure, requested, meter);
  const retained = new SourceSemanticResourceLedger(budget);
  retained.retain(catalog.exposure);
  retained.retain(catalog.spans);
  expect(meter.bytes).toEqual(retained.bytes);
  expect(meter.spentBytes).toBeGreaterThan(retained.spentBytes);
  expect(() => issueHostSpanCatalog(exposure, { pin_span_ids: true },
    new SourceSemanticResourceLedger(budget))).toThrow(SourceSemanticResourceExhausted);
  const tight = new SourceSemanticResourceLedger({ ...budget, memory_bytes: retained.spentBytes });
  expect(() => issueHostSpanCatalog(exposure, requested, tight)).toThrow(SourceSemanticResourceExhausted);
  expect(tight.bytes).toBe(retained.spentBytes);
});
