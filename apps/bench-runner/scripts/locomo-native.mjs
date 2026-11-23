#!/usr/bin/env node
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { installProviderFreeBoundary } from "../../../scripts/test-support/provider-free/provider-free-boundary.ts";

const boundary = installProviderFreeBoundary({
  descendantPreload: new URL("../../../scripts/test-support/provider-free/provider-free-cli-bootstrap.mjs", import.meta.url).href
});
process.on("exit", () => {
  try { boundary.assertSafe(true); }
  catch (error) {
    process.stderr.write(`${error.message}\n`);
    if (process.exitCode !== boundary.signalFailureExitCode) process.exitCode = 1;
  }
});

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  help: { type: "boolean" }, out: { type: "string" }, "data-dir": { type: "string" },
  "pinned-meta-root": { type: "string" }, "model-cache": { type: "string" }, model: { type: "string" },
  "model-artifact-digest": { type: "string" },
  "statement-map": { type: "string" }, manifest: { type: "string" }, reader: { type: "string", default: "end_continuation" },
  "consumer-revision": { type: "string" }, "max-results": { type: "string" }
} });
const usage = `Usage: node apps/bench-runner/scripts/locomo-native.mjs <operation>
  workset  --out <fresh-dir>
  prepare  --out <fresh-dir> --model-cache <dir> --model <id> [--model-artifact-digest <sha256:digest>] [--statement-map <session-map.jsonl>]
  evaluate --out <fresh-dir> --manifest <prepare-dir/manifest.json> [--reader current|end_continuation] [--consumer-revision <revision|current>] [--max-results <1..1000>]
All operations accept --data-dir <locomo10.json parent> and --pinned-meta-root <pin parent>.
The statement map has one {question_id, session_index, cache_file} row per available request chunk.
The question_id is the LoCoMo sample_id, session_index is zero-based and cache paths are relative to the map.
`;
if (values.help) process.stdout.write(usage);
else await run();

async function run() {
  const { AlayaError } = await import("@do-soul/alaya-protocol");
  const [operation] = positionals;
  if (positionals.length !== 1 || !["workset", "prepare", "evaluate"].includes(operation) || !values.out) {
    throw new AlayaError("VALIDATION", usage);
  }
  if (operation === "prepare" && (!values["model-cache"] || !values.model)) {
    throw new AlayaError("VALIDATION", "prepare requires --model-cache and --model");
  }
  if (operation === "evaluate" && (!values.manifest || !["current", "end_continuation"].includes(values.reader))) {
    throw new AlayaError("VALIDATION", "evaluate requires --manifest and a supported reader");
  }
  const { loadNativeLocomo, locomoStatementWorkset } = await import("../dist/datasets/locomo/native/host-session-import.js");
  const dataset = await loadNativeLocomo({ dataDir: values["data-dir"], pinnedMetaRoot: values["pinned-meta-root"] });
  const out = resolve(values.out);
  boundary.assertSafe();
  if (operation === "workset") {
    const { writeLocomoJsonl } = await import("../dist/datasets/locomo/native/evaluate.js");
    mkdirSync(out);
    const rows = locomoStatementWorkset(dataset);
    writeLocomoJsonl(out, "statement-workset.jsonl", rows);
    process.stdout.write(`Wrote ${rows.length} non-empty sessions to ${out}\n`);
  } else if (operation === "prepare") {
    const { prepareLocomoSnapshots } = await import("../dist/datasets/locomo/native/snapshot.js");
    const { loadLocomoStatementOverlay } = await import("../dist/datasets/locomo/native/statement-overlay.js");
    const overlay = values["statement-map"] === undefined ? undefined : loadLocomoStatementOverlay(resolve(values["statement-map"]), dataset);
    const result = await prepareLocomoSnapshots(dataset, { out, model: values.model, modelCache: values["model-cache"],
      modelDigest: values["model-artifact-digest"], overlay });
    process.stdout.write(`Sealed ${result.conversations.length} SQLite snapshots in ${out}\n`);
  } else {
    const { evaluateLocomoSnapshots } = await import("../dist/datasets/locomo/native/evaluate.js");
    const { parseRecallMaxResults } = await import("./recall-harness-selection.mjs");
    const maxResults = parseRecallMaxResults(values["max-results"]);
    const consumerRevision = values["consumer-revision"] === undefined
      ? undefined
      : values["consumer-revision"] === "current"
        ? (await import("../dist/runs/extraction/authority/inspection.js")).readCurrentExtractionAuthorityRevision()
        : values["consumer-revision"];
    const summary = await evaluateLocomoSnapshots(dataset, { out, manifestPath: values.manifest, reader: values.reader,
      ...(consumerRevision === undefined ? {} : { consumerRevision }),
      ...(maxResults === undefined ? {} : { maxResults }) });
    process.stdout.write(JSON.stringify(summary) + "\n");
  }
  boundary.assertSafe(true);
}
