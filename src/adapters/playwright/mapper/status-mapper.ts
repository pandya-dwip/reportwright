import type { TestCase as PwTestCase, TestResult as PwTestResult } from '@playwright/test/reporter';

import type { TestStatus } from '../../../core/models/common.js';
import { normalizeStatus } from '../../../core/normalization/status.js';

export interface MappedPlaywrightStatus {
  readonly status: TestStatus;
  readonly rawStatus: string;
  readonly unexpectedPass: boolean;
}

/**
 * Maps a single Playwright `TestResult.status` together with the test's `expectedStatus`
 * using the M2 `normalizeStatus()` utility.
 *
 * Rules:
 * - `failed` when `expectedStatus === 'failed'` (`test.fail()`) -> `'expectedFailure'` (`rawStatus: 'failed'`).
 * - `passed` when `expectedStatus === 'failed'` (unexpected pass) -> `'failed'` (`rawStatus: 'passed'`).
 * - `timedOut`, `interrupted`, `skipped`, `passed`, `failed` -> normalized via `normalizeStatus()`.
 */
export function mapPlaywrightAttemptStatus(
  rawStatus: PwTestResult['status'],
  expectedStatus: PwTestCase['expectedStatus'],
): MappedPlaywrightStatus {
  if (rawStatus === 'failed' && expectedStatus === 'failed') {
    const normalized = normalizeStatus('expectedFailure');
    return {
      status: normalized.status,
      rawStatus,
      unexpectedPass: false,
    };
  }

  if (rawStatus === 'passed' && expectedStatus === 'failed') {
    return {
      status: 'failed',
      rawStatus,
      unexpectedPass: true,
    };
  }

  const normalized = normalizeStatus(rawStatus);
  return {
    status: normalized.status,
    rawStatus: normalized.rawStatus,
    unexpectedPass: false,
  };
}

/**
 * Resolves the overall logical `TestResult.status` from the ordered list of mapped attempt statuses
 * and Playwright's test outcome.
 */
export function resolveLogicalTestStatus(
  attemptStatuses: readonly MappedPlaywrightStatus[],
): MappedPlaywrightStatus {
  const lastAttempt = attemptStatuses[attemptStatuses.length - 1];
  if (lastAttempt === undefined) {
    return { status: 'unknown', rawStatus: 'unknown', unexpectedPass: false };
  }

  return lastAttempt;
}
