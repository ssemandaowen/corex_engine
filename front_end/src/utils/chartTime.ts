// Converts a candle timestamp to the unit lightweight-charts expects.
// The engine emits candle.time in milliseconds, but lightweight-charts
// requires a UNIX timestamp in seconds. Values already in seconds (< 1e12)
// are passed through unchanged.
import type { UTCTimestamp } from 'lightweight-charts';

export const toChartTime = (t: number): UTCTimestamp =>
  (t > 1e12 ? Math.floor(t / 1000) : Math.floor(t)) as UTCTimestamp;
