export const JSON_STRING_CHUNK_UNITS = 16;

/** Emit precisely JSON.stringify(value), with bounded scalar-safe slices. */
export function* jsonStringChunks(value: string): Generator<string> {
  yield '"';
  let start = 0;
  while (start < value.length) {
    let end = Math.min(start + JSON_STRING_CHUNK_UNITS, value.length);
    const prior = value.charCodeAt(end - 1), next = value.charCodeAt(end);
    if (prior >= 0xd800 && prior <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end--;
    yield JSON.stringify(value.slice(start, end)).slice(1, -1);
    start = end;
  }
  yield '"';
}
