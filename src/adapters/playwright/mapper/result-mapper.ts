import type { TestCase as PwTestCase } from '@playwright/test/reporter';

import type { BrowserInfo } from '../../../core/models/common.js';
import type { TestAttempt } from '../../../core/models/test-attempt.js';
import type { TestResult } from '../../../core/models/test-result.js';
import { normalizeTimestamp } from '../../../core/normalization/timestamp.js';
import { resolveLogicalTestStatus, type MappedPlaywrightStatus } from './status-mapper.js';

export interface BuildTestResultParams {
  readonly resultId: string;
  readonly testCaseId: string;
  readonly executionId: string;
  readonly pwTest: PwTestCase;
  readonly projectName: string | undefined;
  readonly browser: BrowserInfo | undefined;
  readonly attempts: readonly TestAttempt[];
  readonly attemptStatuses: readonly MappedPlaywrightStatus[];
}

/**
 * Aggregates ordered `TestAttempt` records into a single logical `TestResult`.
 * Enforces M2 ownership: errors, steps, and attachments remain on `TestAttempt` only.
 */
export function buildPlaywrightTestResult(params: BuildTestResultParams): TestResult {
  const {
    resultId,
    testCaseId,
    executionId,
    pwTest,
    projectName,
    browser,
    attempts,
    attemptStatuses,
  } = params;

  const logicalStatus = resolveLogicalTestStatus(attemptStatuses);
  const totalDurationMs = attempts.reduce((sum, attempt) => sum + attempt.durationMs, 0);
  const firstAttempt = attempts[0];
  const lastAttempt = attempts[attempts.length - 1];
  const startedAt = firstAttempt?.startedAt ?? normalizeTimestamp(new Date());
  const finishedAt = lastAttempt?.finishedAt;
  const retryCount = Math.max(0, attempts.length - 1);

  return {
    id: resultId,
    testCaseId,
    executionId,
    ...(projectName !== undefined && projectName.length > 0 ? { projectName } : {}),
    ...(browser !== undefined ? { browser } : {}),
    status: logicalStatus.status,
    rawStatus: logicalStatus.rawStatus,
    durationMs: totalDurationMs,
    startedAt,
    ...(finishedAt !== undefined ? { finishedAt } : {}),
    retryCount,
    attempts: [...attempts],
    metadata: {
      playwrightTestId: pwTest.id,
      expectedStatus: pwTest.expectedStatus,
      outcome: pwTest.outcome(),
      repeatEachIndex: pwTest.repeatEachIndex,
      ...(logicalStatus.unexpectedPass ? { unexpectedPass: true } : {}),
    },
  };
}
