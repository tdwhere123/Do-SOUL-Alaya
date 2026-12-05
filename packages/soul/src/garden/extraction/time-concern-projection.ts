import { parseAbsoluteTemporalWindow } from "@do-soul/alaya-graph-algorithms";
import type { TimePrecision, TimeSource } from "@do-soul/alaya-protocol";

export interface TemporalProjection {
  readonly event_time_start: string;
  readonly event_time_end: string;
  readonly time_precision: TimePrecision;
  readonly time_source: TimeSource;
  readonly projection_schema_version: 1;
}

export function resolveTemporalProjection(literal: string): TemporalProjection | null {
  const window = parseAbsoluteTemporalWindow(literal);
  if (window === null) return null;
  return {
    event_time_start: new Date(window.startMs).toISOString(),
    event_time_end: new Date(window.endMs).toISOString(),
    time_precision: window.precision === "instant" ? "range" : window.precision,
    time_source: "explicit",
    projection_schema_version: 1
  };
}
