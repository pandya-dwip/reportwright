import { describe, expect, it } from 'vitest';

import {
  mapPlaywrightAttemptStatus,
  resolveLogicalTestStatus,
} from '../../../../src/adapters/playwright/mapper/status-mapper.js';

describe('Playwright status mapping', () => {
  it('maps standard Playwright attempt statuses accurately', () => {
    expect(mapPlaywrightAttemptStatus('passed', 'passed')).toEqual({
      status: 'passed',
      rawStatus: 'passed',
      unexpectedPass: false,
    });

    expect(mapPlaywrightAttemptStatus('failed', 'passed')).toEqual({
      status: 'failed',
      rawStatus: 'failed',
      unexpectedPass: false,
    });

    expect(mapPlaywrightAttemptStatus('timedOut', 'passed')).toEqual({
      status: 'timedOut',
      rawStatus: 'timedOut',
      unexpectedPass: false,
    });

    expect(mapPlaywrightAttemptStatus('skipped', 'skipped')).toEqual({
      status: 'skipped',
      rawStatus: 'skipped',
      unexpectedPass: false,
    });

    expect(mapPlaywrightAttemptStatus('interrupted', 'passed')).toEqual({
      status: 'interrupted',
      rawStatus: 'interrupted',
      unexpectedPass: false,
    });
  });

  it('handles expected failures (test.fail) and unexpected passes deliberately', () => {
    // test.fail() that fails as expected -> expectedFailure
    expect(mapPlaywrightAttemptStatus('failed', 'failed')).toEqual({
      status: 'expectedFailure',
      rawStatus: 'failed',
      unexpectedPass: false,
    });

    // test.fail() that unexpectedly passes -> failed (with rawStatus 'passed')
    expect(mapPlaywrightAttemptStatus('passed', 'failed')).toEqual({
      status: 'failed',
      rawStatus: 'passed',
      unexpectedPass: true,
    });
  });

  it('resolves logical test status across retries from final attempt', () => {
    const failedThenPassed = resolveLogicalTestStatus([
      mapPlaywrightAttemptStatus('failed', 'passed'),
      mapPlaywrightAttemptStatus('passed', 'passed'),
    ]);
    expect(failedThenPassed.status).toBe('passed');

    const failedAll = resolveLogicalTestStatus([
      mapPlaywrightAttemptStatus('failed', 'passed'),
      mapPlaywrightAttemptStatus('timedOut', 'passed'),
    ]);
    expect(failedAll.status).toBe('timedOut');

    expect(resolveLogicalTestStatus([]).status).toBe('unknown');
  });
});
