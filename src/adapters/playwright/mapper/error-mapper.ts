import type { TestError } from '@playwright/test/reporter';

import type { ErrorInfo } from '../../../core/models/common.js';
import { mapPlaywrightLocation } from './path-utils.js';
import { errorCause } from '../compat.js';

const ERROR_NAME_PREFIX_PATTERN = /^([A-Za-z_$][A-Za-z0-9_$]*Error|Error):/;
const EXPECTED_LINE_PATTERN = /^\s*Expected(?: string| pattern| value)?:\s*(.+)$/m;
const ACTUAL_LINE_PATTERN = /^\s*Received(?: string| value)?:\s*(.+)$/m;

function stripAnsi(value: string): string {
  // Remove ANSI escape sequences so error messages and extracted values stay clean in reports.
  let result = '';
  let index = 0;
  while (index < value.length) {
    if (value.charCodeAt(index) === 27 && value[index + 1] === '[') {
      const end = value.indexOf('m', index + 2);
      if (end !== -1) {
        index = end + 1;
        continue;
      }
    }
    result += value[index] ?? '';
    index += 1;
  }
  return result;
}

function extractErrorName(pwError: TestError): string | undefined {
  const source = pwError.stack ?? pwError.message;
  if (source === undefined) {
    return undefined;
  }
  const clean = stripAnsi(source).trimStart();
  const match = ERROR_NAME_PREFIX_PATTERN.exec(clean);
  return match?.[1];
}

function extractExpectValues(message: string): { expected?: string; actual?: string } {
  const clean = stripAnsi(message);
  const expectedMatch = EXPECTED_LINE_PATTERN.exec(clean);
  const actualMatch = ACTUAL_LINE_PATTERN.exec(clean);

  return {
    ...(expectedMatch?.[1] !== undefined ? { expected: expectedMatch[1].trim() } : {}),
    ...(actualMatch?.[1] !== undefined ? { actual: actualMatch[1].trim() } : {}),
  };
}

/**
 * Maps a Playwright `TestError` (including recursive `cause` chains) into ReportWright `ErrorInfo`.
 */
export function mapPlaywrightError(
  pwError: TestError,
  rootDir?: string,
  seen = new Set<TestError>(),
): ErrorInfo {
  seen.add(pwError);

  const rawMessage = pwError.message ?? pwError.value ?? 'Unknown Playwright error';
  const cleanMessage = stripAnsi(rawMessage);
  const name = extractErrorName(pwError);
  const location = mapPlaywrightLocation(pwError.location, rootDir);
  const { expected, actual } = extractExpectValues(rawMessage);
  const pwCause = errorCause(pwError);
  const cause =
    pwCause !== undefined && !seen.has(pwCause)
      ? mapPlaywrightError(pwCause, rootDir, seen)
      : undefined;

  return {
    message: cleanMessage,
    ...(name !== undefined ? { name } : {}),
    ...(pwError.stack !== undefined ? { stack: stripAnsi(pwError.stack) } : {}),
    ...(location !== undefined ? { location } : {}),
    ...(expected !== undefined ? { expected } : {}),
    ...(actual !== undefined ? { actual } : {}),
    ...(pwError.snippet !== undefined ? { snippet: stripAnsi(pwError.snippet) } : {}),
    ...(cause !== undefined ? { cause } : {}),
    ...(pwError.value !== undefined ? { metadata: { thrownValue: pwError.value } } : {}),
  };
}

/**
 * Collects unique `ErrorInfo` entries from a Playwright `TestResult`'s `errors` and `error` fields.
 */
export function mapPlaywrightErrors(
  errors: readonly TestError[],
  fallbackError: TestError | undefined,
  rootDir?: string,
): readonly ErrorInfo[] {
  const sourceErrors =
    errors.length > 0 ? errors : fallbackError !== undefined ? [fallbackError] : [];
  return sourceErrors.map((err) => mapPlaywrightError(err, rootDir));
}
