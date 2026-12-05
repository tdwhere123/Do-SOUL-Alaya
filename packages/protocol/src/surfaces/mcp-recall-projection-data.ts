/** Compare decoded JSON without materializing canonical strings. Object key
 * order and omitted optional properties have no wire meaning. */
export function sameRecallProjectionData(left: unknown, right: unknown, scan?: (units: number) => void): boolean {
  scan?.(8 + (typeof left === "string" ? left.length : 0));
  if (left === right) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  if (Array.isArray(left) && left.length !== (right as unknown[]).length) return false;
  const a = left as Record<string, unknown>, b = right as Record<string, unknown>;
  for (const key in a) {
    scan?.(8);
    if (Object.hasOwn(a, key) && !sameRecallProjectionData(a[key], Object.hasOwn(b, key) ? b[key] : undefined, scan)) return false;
  }
  for (const key in b) {
    scan?.(8);
    if (Object.hasOwn(b, key) && b[key] !== undefined && !Object.hasOwn(a, key)) return false;
  }
  return true;
}
