import type { IsoTimestamp } from '../models/common.js';

/**
 * Supported timestamp inputs for normalization.
 * Numeric values are explicitly interpreted as Unix epoch milliseconds.
 */
export type TimestampInput = string | number | Date;

/**
 * Normalizes a date/time input into a canonical ISO 8601 UTC timestamp string (`IsoTimestamp`).
 *
 * - `string`: must be a non-empty parseable date/time string.
 * - `number`: must be a finite Unix epoch timestamp in milliseconds.
 * - `Date`: must represent a valid date (`!Number.isNaN(date.getTime())`).
 */
export function normalizeTimestamp(input: TimestampInput): IsoTimestamp {
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) {
      throw new RangeError('Invalid Date instance provided to normalizeTimestamp.');
    }
    return input.toISOString();
  }

  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new RangeError(
        `Invalid numeric timestamp: expected finite epoch milliseconds, received ${String(input)}.`,
      );
    }
    const date = new Date(input);
    if (Number.isNaN(date.getTime())) {
      throw new RangeError(`Numeric timestamp out of valid Date range: ${String(input)}.`);
    }
    return date.toISOString();
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.length === 0) {
      throw new RangeError('Invalid timestamp: string input must not be empty.');
    }
    const parsedMs = Date.parse(trimmed);
    if (Number.isNaN(parsedMs)) {
      throw new RangeError(`Invalid timestamp string: "${input}".`);
    }
    return new Date(parsedMs).toISOString();
  }

  throw new TypeError(
    `Unsupported timestamp input type "${typeof input}". Expected string, number, or Date.`,
  );
}
