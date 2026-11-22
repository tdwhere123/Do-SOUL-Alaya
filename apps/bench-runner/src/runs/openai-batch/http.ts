import { AlayaError } from "@do-soul/alaya-protocol";
import type { OpenAiBatchHttp } from "./contract.js";
import { MAX_OPENAI_BATCH_ARTIFACT_BYTES } from "./plan.js";

export const DEFAULT_OPENAI_ENDPOINT = "https://api.openai.com/v1";
const DEFAULT_OPENAI_SECRET_REF = "env:OPENAI_API_KEY";

/** Resolve OpenAI API key from an `env:<VAR>` reference without exposing secret bytes in errors. */
export function resolveOpenAiApiKey(
  env: Readonly<Record<string, string | undefined>> = process.env,
  secretRef: string = DEFAULT_OPENAI_SECRET_REF
): string {
  const trimmed = secretRef.trim();
  if (!trimmed.startsWith("env:")) {
    throw new AlayaError("VALIDATION", "OpenAI secret reference must use env:<VAR_NAME>");
  }
  const envName = trimmed.slice("env:".length).trim();
  if (!/^[A-Z][A-Z0-9_]*$/u.test(envName)) {
    throw new AlayaError("VALIDATION", "OpenAI secret env variable name is invalid");
  }
  const value = env[envName]?.trim();
  if (value === undefined || value.length === 0) {
    throw new AlayaError("UNAVAILABLE", `OpenAI API key is missing in ${trimmed}`);
  }
  return value;
}

/** Normalize an OpenAI API base URL so `/v1` is present exactly once without a trailing slash. */
export function normalizeOpenAiEndpoint(endpoint: string = DEFAULT_OPENAI_ENDPOINT): URL {
  const parsed = new URL(endpoint.trim());
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new AlayaError("VALIDATION", "OpenAI endpoint must use http or https");
  }
  const cleanPath = parsed.pathname.replace(/\/+$/u, "");
  parsed.pathname = cleanPath === "" ? "/v1" : cleanPath;
  parsed.search = "";
  parsed.hash = "";
  return parsed;
}

/** Create an HTTP adapter for OpenAI Batch API (`/v1/files` and `/v1/batches`). */
export function createOpenAiBatchHttp(input: {
  readonly apiKey: string;
  readonly endpoint?: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs: number;
  readonly maxResponseBytes?: number;
}): OpenAiBatchHttp {
  const endpoint = normalizeOpenAiEndpoint(input.endpoint ?? DEFAULT_OPENAI_ENDPOINT);
  const maxBytes = input.maxResponseBytes ?? MAX_OPENAI_BATCH_ARTIFACT_BYTES;
  if (
    !Number.isSafeInteger(input.timeoutMs) ||
    input.timeoutMs <= 0 ||
    !Number.isSafeInteger(maxBytes) ||
    maxBytes <= 0 ||
    maxBytes > MAX_OPENAI_BATCH_ARTIFACT_BYTES
  ) {
    throw new AlayaError("VALIDATION", "invalid OpenAI Batch HTTP bound");
  }
  const fetchImpl = input.fetch ?? fetch;
  const baseHref = endpoint.href.replace(/\/+$/u, "");

  async function request(subpath: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
    const url = new URL(`${baseHref}${subpath}`);
    if (url.origin !== endpoint.origin) {
      throw new AlayaError("CONFLICT", "foreign OpenAI Batch request URL");
    }
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${input.apiKey}`);
    const response = await fetchImpl(url, {
      ...init,
      redirect: "error",
      headers,
      signal:
        signal === undefined
          ? AbortSignal.timeout(input.timeoutMs)
          : AbortSignal.any([signal, AbortSignal.timeout(input.timeoutMs)])
    });
    if (!response.ok) {
      const detail = await readErrorSummary(response);
      throw new AlayaError(
        response.status === 429 || response.status >= 500 ? "UNAVAILABLE" : "VALIDATION",
        `OpenAI Batch HTTP ${response.status}${detail}`,
        { statusCode: response.status }
      );
    }
    return response;
  }

  const json = async (subpath: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> =>
    JSON.parse(await readBoundedResponse(await request(subpath, init, signal), maxBytes));

  return {
    endpoint: baseHref,
    upload: async (jsonl, filename, signal) => {
      const bytes = Buffer.byteLength(jsonl, "utf8");
      if (bytes > MAX_OPENAI_BATCH_ARTIFACT_BYTES) {
        throw new AlayaError("VALIDATION", "OpenAI Batch upload exceeds local limit");
      }
      const form = new FormData();
      form.append("purpose", "batch");
      form.append("file", new Blob([jsonl], { type: "application/jsonl" }), filename);
      const uploaded = asRecord(await json("/files", { method: "POST", body: form }, signal), "upload response");
      return requireNonEmptyId(uploaded.id, "file");
    },
    create: (inputFileId, metadata, signal) => {
      const id = requireNonEmptyId(inputFileId, "file");
      return json(
        "/batches",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            input_file_id: id,
            endpoint: "/v1/chat/completions",
            completion_window: "24h",
            metadata
          })
        },
        signal
      );
    },
    get: (batchId, signal) => json(`/batches/${encodeURIComponent(requireNonEmptyId(batchId, "batch"))}`, {}, signal),
    cancel: (batchId, signal) =>
      json(`/batches/${encodeURIComponent(requireNonEmptyId(batchId, "batch"))}/cancel`, { method: "POST" }, signal),
    download: async (fileId, signal) =>
      readBoundedResponse(
        await request(`/files/${encodeURIComponent(requireNonEmptyId(fileId, "file"))}/content`, {}, signal),
        maxBytes
      )
  };
}

async function readErrorSummary(response: Response): Promise<string> {
  try {
    const raw = await readBoundedResponse(response, 16 * 1024);
    const parsed = JSON.parse(raw) as { readonly error?: { readonly message?: unknown; readonly code?: unknown } };
    const msg = typeof parsed?.error?.message === "string" ? parsed.error.message.slice(0, 200) : "";
    const code = typeof parsed?.error?.code === "string" ? ` (${parsed.error.code})` : "";
    return msg.length > 0 ? `: ${msg}${code}` : "";
  } catch {
    await response.body?.cancel().catch(() => undefined);
    return "";
  }
}

export async function readBoundedResponse(response: Response, maxBytes: number): Promise<string> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) {
    await response.body?.cancel();
    throw new AlayaError("CONFLICT", "OpenAI response exceeds byte cap");
  }
  const reader = response.body?.getReader();
  if (reader === undefined) {
    throw new AlayaError("UNAVAILABLE", "OpenAI response body missing");
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > maxBytes) {
        throw new AlayaError("CONFLICT", "OpenAI response exceeds byte cap");
      }
      chunks.push(next.value);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new AlayaError("VALIDATION", `malformed OpenAI ${label}`);
  }
  return value as Record<string, unknown>;
}

export function requireNonEmptyId(value: unknown, kind: string): string {
  if (typeof value !== "string" || value.trim().length === 0 || /[\s/\\]/u.test(value)) {
    throw new AlayaError("VALIDATION", `invalid OpenAI ${kind} identifier`);
  }
  return value;
}
