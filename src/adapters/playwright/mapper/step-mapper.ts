import type { TestStep as PwTestStep } from '@playwright/test/reporter';

import type { TestStatus } from '../../../core/models/common.js';
import type { TestStep } from '../../../core/models/test-step.js';
import { normalizeDurationMs } from '../../../core/normalization/duration.js';
import { normalizeTimestamp } from '../../../core/normalization/timestamp.js';
import { mapPlaywrightError } from './error-mapper.js';
import { mapPlaywrightLocation } from './path-utils.js';
import { stepSubtitle } from '../compat.js';

function resolveStepStatus(pwStep: PwTestStep): TestStatus {
  if (pwStep.error !== undefined) {
    // ponytail: Playwright exposes no step-level status; timeouts are recognised by message text.
    const message = pwStep.error.message ?? '';
    return message.toLowerCase().includes('timeout') ? 'timedOut' : 'failed';
  }
  // Playwright reports `duration: -1` for a step that never ended (e.g. the run was interrupted).
  if (pwStep.duration < 0) {
    return 'interrupted';
  }
  return 'passed';
}

function mapStepNode(
  pwStep: PwTestStep,
  idPrefix: string,
  indexPath: string,
  parentStepId: string | undefined,
  rootDir?: string,
): TestStep {
  const id = `${idPrefix}-step-${indexPath}`;
  const rawDuration =
    typeof pwStep.duration === 'number' && Number.isFinite(pwStep.duration) ? pwStep.duration : 0;
  const durationMs = normalizeDurationMs(Math.max(0, rawDuration), 'ms');

  let startedAt: string | undefined;
  let finishedAt: string | undefined;
  if (pwStep.startTime instanceof Date && !Number.isNaN(pwStep.startTime.getTime())) {
    startedAt = normalizeTimestamp(pwStep.startTime);
    finishedAt = normalizeTimestamp(pwStep.startTime.getTime() + durationMs);
  }

  const status = resolveStepStatus(pwStep);
  const error = pwStep.error !== undefined ? mapPlaywrightError(pwStep.error, rootDir) : undefined;
  const location = mapPlaywrightLocation(pwStep.location, rootDir);
  const childSteps = pwStep.steps.map((child, childIndex) =>
    mapStepNode(child, idPrefix, `${indexPath}.${String(childIndex + 1)}`, id, rootDir),
  );

  const subtitle = stepSubtitle(pwStep);

  return {
    id,
    title: pwStep.title,
    ...(pwStep.category.length > 0 ? { category: pwStep.category } : {}),
    durationMs,
    ...(startedAt !== undefined ? { startedAt } : {}),
    ...(finishedAt !== undefined ? { finishedAt } : {}),
    status,
    ...(parentStepId !== undefined ? { parentStepId } : {}),
    steps: childSteps,
    ...(location !== undefined ? { location } : {}),
    ...(error !== undefined ? { error } : {}),
    ...(subtitle !== undefined || rawDuration < 0
      ? {
          metadata: {
            ...(subtitle !== undefined ? { subtitle } : {}),
            ...(rawDuration < 0 ? { incompleteRawDurationMs: rawDuration } : {}),
          },
        }
      : {}),
  };
}

/**
 * Recursively maps Playwright `TestStep` trees into ReportWright `TestStep` hierarchies,
 * preserving parent-child links, categories, timings, locations, and errors.
 */
export function mapPlaywrightSteps(
  pwSteps: readonly PwTestStep[],
  idPrefix: string,
  rootDir?: string,
): readonly TestStep[] {
  return pwSteps.map((step, index) =>
    mapStepNode(step, idPrefix, String(index + 1), undefined, rootDir),
  );
}
