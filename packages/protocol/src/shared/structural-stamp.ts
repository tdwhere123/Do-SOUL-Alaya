import { canonicalJson } from "../recall/selection/capture/canonical-json.js";

const FNV_OFFSET_BASIS_A = 0xcbf29ce484222325n;
const FNV_PRIME_A = 0x100000001b3n;
const FNV_OFFSET_BASIS_B = 0x9e3779b97f4a7c15n;
const FNV_PRIME_B = 0xbf58476d1ce4e5b9n;
const MASK_64 = 0xffffffffffffffffn;

function splitMix64(x: bigint): bigint {
  let z = (x + 0x9e3779b97f4a7c15n) & MASK_64;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK_64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK_64;
  return (z ^ (z >> 31n)) & MASK_64;
}

function serializeStampPayload(payload: unknown): string {
  if (typeof payload === "string") return payload;
  if (payload === undefined) return "undefined";
  return canonicalJson(payload);
}

/**
 * Deterministic, non-cryptographic 128-bit structural stamp for in-memory
 * correlation and change detection. Never use for security, integrity proofs,
 * or content-addressed persistence rows where SHA-256 is contracted.
 *
 * Uses UTF-16 code units directly so lone surrogates never collapse to U+FFFD
 * and never throw URIError, and canonicalJson for structured tuple/record inputs.
 */
export function structuralStampHex(domain: string, payload: unknown): string {
  const serialized = serializeStampPayload(payload);
  let a = FNV_OFFSET_BASIS_A;
  let b = FNV_OFFSET_BASIS_B;

  for (let i = 0; i < domain.length; i += 1) {
    const code = domain.charCodeAt(i);
    const lo = BigInt(code & 0xff);
    const hi = BigInt((code >> 8) & 0xff);
    a = ((a ^ lo) * FNV_PRIME_A) & MASK_64;
    b = ((b ^ (lo + 0x1dn)) * FNV_PRIME_B) & MASK_64;
    a = ((a ^ hi) * FNV_PRIME_A) & MASK_64;
    b = ((b ^ (hi + 0x1dn)) * FNV_PRIME_B) & MASK_64;
  }

  // Domain separator prevents ("ab", "c") colliding with ("a", "bc").
  a = ((a ^ 0xffn) * FNV_PRIME_A) & MASK_64;
  b = ((b ^ 0x55n) * FNV_PRIME_B) & MASK_64;

  // Type tag separates raw string inputs from structured JSON payloads.
  const kindTag = typeof payload === "string" ? 0x11n : 0x22n;
  a = ((a ^ kindTag) * FNV_PRIME_A) & MASK_64;
  b = ((b ^ kindTag) * FNV_PRIME_B) & MASK_64;

  for (let i = 0; i < serialized.length; i += 1) {
    const code = serialized.charCodeAt(i);
    const lo = BigInt(code & 0xff);
    const hi = BigInt((code >> 8) & 0xff);
    a = ((a ^ lo) * FNV_PRIME_A) & MASK_64;
    b = ((b ^ lo) * FNV_PRIME_B) & MASK_64;
    a = ((a ^ hi) * FNV_PRIME_A) & MASK_64;
    b = ((b ^ hi) * FNV_PRIME_B) & MASK_64;
  }

  a = ((a ^ BigInt(serialized.length)) * FNV_PRIME_A) & MASK_64;
  b = ((b ^ BigInt(domain.length)) * FNV_PRIME_B) & MASK_64;

  const hi = splitMix64(a ^ (b >> 17n));
  const lo = splitMix64(b ^ (a << 13n));
  return `${hi.toString(16).padStart(16, "0")}${lo.toString(16).padStart(16, "0")}`;
}

export function structuralStamp(domain: string, payload: unknown): string {
  return `${domain}:${structuralStampHex(domain, payload)}`;
}
