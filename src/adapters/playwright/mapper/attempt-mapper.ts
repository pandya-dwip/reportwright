import type { TestCase as PwTestCase, TestResult as PwTestResult } from '@playwright/test/reporter';

import type { ReportWrightConfig } from '../../../core/config/types.js';
import type { TestAttempt } from '../../../core/models/test-attempt.js';
import { normalizeDurationMs } from '../../../core/normalization/duration.js';
import { normalizeTimestamp } from '../../../core/normalization/timestamp.js';
import { resultAnnotations } from '../compat.js';
import type { PlaywrightCollectionDiagnostic } from '../types.js';
import { mapPlaywrightAttachments } from './attachment-mapper.js';
import { mapPlaywrightErrors } from './error-mapper.js';
import { mapPlaywrightAttemptStatus, type MappedPlaywrightStatus } from './status-mapper.js';
import { mapPlaywrightSteps } from './step-mapper.js';

export interface MapAttemptOutput {
  readonly attempt: TestAttempt;
  readonly mappedStatus: MappedPlaywrightStatus;
  readonly diagnostics: readonly PlaywrightCollectionDiagnostic[];
  /** In-memory attachment bodies keyed by `Attachment.id`. */
  readonly attachmentBodies: ReadonlyMap<string, Uint8Array>;
}

/**
 * Maps a Playwright `TestResult` (single execution try) into a ReportWright `TestAttempt`.
 * Converts Playwright's 0-based `retry` index into a 1-based `attemptNumber` (`retry + 1`).
 */
export function mapPlaywrightAttempt(
  pwTest: PwTestCase,
  pwResult: PwTestResult,
  resultId: string,
  config: ReportWrightConfig,
  rootDir?: string,
): MapAttemptOutput {
  const retryIndex =
    typeof pwResult.retry === 'number' && Number.isFinite(pwResult.retry) && pwResult.retry >= 0
      ? pwResult.retry
      : 0;
  const attemptNumber = retryIndex + 1;
  const attemptPrefix = `${resultId}-attempt-${String(attemptNumber)}`;

  const mappedStatus = mapPlaywrightAttemptStatus(pwResult.status, pwTest.expectedStatus);

  const rawDuration =
    typeof pwResult.duration === 'number' && Number.isFinite(pwResult.duration)
      ? pwResult.duration
      : 0;
  const durationMs = normalizeDurationMs(Math.max(0, rawDuration), 'ms');

  const startedAt =
    pwResult.startTime instanceof Date && !Number.isNaN(pwResult.startTime.getTime())
      ? normalizeTimestamp(pwResult.startTime)
      : new Date().toISOString();
  const finishedAt = normalizeTimestamp(Date.parse(startedAt) + durationMs);

  const errors = mapPlaywrightErrors(pwResult.errors, pwResult.error, rootDir);
  const steps = mapPlaywrightSteps(pwResult.steps, attemptPrefix, rootDir);
  const attachmentResult = mapPlaywrightAttachments(
    pwResult.attachments,
    attemptPrefix,
    config.attachments,
    rootDir,
  );

  const workerIndex =
    typeof pwResult.workerIndex === 'number' && pwResult.workerIndex >= 0
      ? pwResult.workerIndex
      : undefined;

  const attempt: TestAttempt = {
    attemptNumber,
    status: mappedStatus.status,
    rawStatus: mappedStatus.rawStatus,
    durationMs,
    startedAt,
    finishedAt,
    errors,
    steps,
    ...(attachmentResult.attachments !== undefined
      ? { attachments: attachmentResult.attachments }
      : {}),
    ...(workerIndex !== undefined ? { workerIndex } : {}),
    metadata: {
      playwrightRetryIndex: retryIndex,
      parallelIndex: pwResult.parallelIndex,
      expectedStatus: pwTest.expectedStatus,
      ...(pwResult.status === 'timedOut' ? { timeoutMs: pwTest.timeout } : {}),
      ...(mappedStatus.unexpectedPass ? { unexpectedPass: true } : {}),
      ...(resultAnnotations(pwResult, pwTest).length > 0
        ? {
            annotations: resultAnnotations(pwResult, pwTest).map((annotation) => ({
              type: annotation.type,
              ...(annotation.description !== undefined
                ? { description: annotation.description }
                : {}),
            })),
          }
        : {}),
    },
  };

  return {
    attempt,
    mappedStatus,
    diagnostics: attachmentResult.diagnostics,
    attachmentBodies: attachmentResult.bodies,
  };
}
