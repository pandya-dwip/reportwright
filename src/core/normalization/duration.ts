import type { DurationMs } from '../models/common.js';
import { normalizeTimestamp, type TimestampInput } from './timestamp.js';

/**
 * Supported explicit units for duration normalization.
 */
export type DurationUnit = 'ms' | 's' | 'us' | 'ns';

const UNIT_MULTIPLIERS: Readonly<Record<DurationUnit, number>> = {
  ms: 1,
  s: 1000,
  us: 0.001,
  ns: 0.000001,
};

/**
 * Converts a finite non-negative duration in an explicit `unit` into `DurationMs`.
 * Requires an explicit unit (defaulting to `'ms'`) to avoid ambiguous implicit conversions.
 */
export function normalizeDurationMs(value: number, unit: DurationUnit = 'ms'): DurationMs {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(
      `Invalid duration value: expected a finite non-negative number, received ${String(value)}.`,
    );
  }

  const multiplier = Object.hasOwn(UNIT_MULTIPLIERS, unit) ? UNIT_MULTIPLIERS[unit] : undefined;
  if (multiplier === undefined) {
    const rawUnit: unknown = unit;
    throw new RangeError(
      `Unsupported duration unit "${String(rawUnit)}". Expected one of "ms", "s", "us", or "ns".`,
    );
  }

  const result = value * multiplier;
  if (!Number.isFinite(result)) {
    throw new RangeError(`Normalized duration overflowed for value ${String(value)} (${unit}).`);
  }

  return result;
}

/**
 * Computes elapsed `DurationMs` between two timestamps.
 * Throws `RangeError` if either timestamp is invalid or `finishedAt` precedes `startedAt`.
 */
export function calculateDurationMs(
  startedAt: TimestampInput,
  finishedAt: TimestampInput,
): DurationMs {
  const startIso = normalizeTimestamp(startedAt);
  const finishIso = normalizeTimestamp(finishedAt);
  const elapsed = Date.parse(finishIso) - Date.parse(startIso);

  if (elapsed < 0) {
    throw new RangeError(
      `Invalid duration range: finishedAt (${finishIso}) precedes startedAt (${startIso}).`,
    );
  }

  return elapsed;
}
