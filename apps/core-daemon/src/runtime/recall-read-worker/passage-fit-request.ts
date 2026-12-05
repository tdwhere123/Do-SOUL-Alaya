import { AlayaError } from "@do-soul/alaya-protocol";
import { ConditionalFieldRecallWorkerPayloadSchema, type ConditionalFieldRecallWorkerPayload } from "./protocol.js";

type PreparedRoute = NonNullable<ConditionalFieldRecallWorkerPayload["prepared_query"]>;
const FLOAT_BYTES = Float32Array.BYTES_PER_ELEMENT;

function captureRoute({ vector, receipt }: Pick<PreparedRoute, "vector" | "receipt">) {
  if (vector.status === "unavailable") return { receipt, vector };
  // A single JSON string keeps evidence-condition vectors within the observer's node limit.
  const bytes = Buffer.alloc(vector.embedding.byteLength);
  vector.embedding.forEach((value, i) => { bytes.writeFloatLE(value, i * FLOAT_BYTES); });
  return { receipt, vector: { ...vector, embedding: bytes.toString("base64") } };
}

function restoreRoute({ vector, receipt }: ReturnType<typeof captureRoute>) {
  if (vector.status === "unavailable") return { receipt, vector };
  const bytes = Buffer.from(vector.embedding, "base64");
  if (bytes.length % FLOAT_BYTES !== 0 || bytes.toString("base64") !== vector.embedding) {
    throw new AlayaError("VALIDATION", "invalid captured passage fit vector");
  }
  const embedding = Float32Array.from({ length: bytes.length / FLOAT_BYTES }, (_, i) => bytes.readFloatLE(i * FLOAT_BYTES));
  return { receipt, vector: { ...vector, embedding } };
}

/** Replay input for the SQLite worker, with a lossless JSON form for prepared vectors. */
export function capturePassageFitRequest(payload: ConditionalFieldRecallWorkerPayload) {
  const { prepared_query, ...request } = payload;
  return { ...request, ...(prepared_query === undefined ? {} : { prepared_query: {
    ...captureRoute(prepared_query),
    ...(prepared_query.supplemental === undefined ? {} : { supplemental: captureRoute(prepared_query.supplemental) }),
    ...(prepared_query.evidence === undefined ? {} : { evidence: prepared_query.evidence.map(captureRoute) }),
    ...(prepared_query.bridge_routes === undefined ? {} : {
      bridge_routes: Object.fromEntries(Object.entries(prepared_query.bridge_routes).map(([k, r]) => [k, captureRoute(r)]))
    }),
    ...(prepared_query.bridge_preflight_cost === undefined ? {} : {
      bridge_preflight_cost: prepared_query.bridge_preflight_cost
    })
  } }) };
}

export function restorePassageFitRequest(capture: ReturnType<typeof capturePassageFitRequest>): ConditionalFieldRecallWorkerPayload {
  const { prepared_query, ...request } = capture;
  return ConditionalFieldRecallWorkerPayloadSchema.parse({ ...request, ...(prepared_query === undefined ? {} : { prepared_query: {
    ...restoreRoute(prepared_query),
    ...(prepared_query.supplemental === undefined ? {} : { supplemental: restoreRoute(prepared_query.supplemental) }),
    ...(prepared_query.evidence === undefined ? {} : { evidence: prepared_query.evidence.map(restoreRoute) }),
    ...(prepared_query.bridge_routes === undefined ? {} : {
      bridge_routes: Object.fromEntries(Object.entries(prepared_query.bridge_routes).map(([k, r]) => [k, restoreRoute(r)]))
    }),
    ...(prepared_query.bridge_preflight_cost === undefined ? {} : {
      bridge_preflight_cost: prepared_query.bridge_preflight_cost
    })
  } }) });
}
