import { describe, expect, it } from 'vitest';

import {
  computeFailureGroups,
  computeReportSummary,
  type ReportDataset,
} from '../../../src/index.js';
import { at, buildDataset } from '../../fixtures/report-dataset.js';

describe('computeReportSummary', () => {
  it('counts results per status, flaky results, retries, and pass rate', () => {
    // tc-0 passed, tc-1 failed→passed (flaky), tc-2 failed→failed; two projects each.
    const summary = computeReportSummary(buildDataset(), {});
    expect(summary.results.total).toBe(6);
    expect(summary.results.counts.passed).toBe(4);
    expect(summary.results.counts.failed).toBe(2);
    expect(summary.results.flaky).toBe(2);
    expect(summary.results.retries).toBe(4);
    expect(summary.results.passRate).toBeCloseTo(4 / 6);
    expect(summary.overallStatus).toBe('failed');
    expect(summary.byProject.map((group) => [group.name, group.total, group.flaky])).toEqual([
      ['chromium', 3, 1],
      ['firefox', 3, 1],
    ]);
    expect(summary.byBrowser).toHaveLength(2);
  });

  it('excludes skipped results from the pass rate and counts expected failures as passing', () => {
    const summary = computeReportSummary(
      buildDataset({
        projects: ['only'],
        statusFor: (index) => [
          (['passed', 'skipped', 'expectedFailure'] as const)[index] ?? 'passed',
        ],
      }),
      {},
    );
    expect(summary.results.passRate).toBe(1);
    expect(summary.overallStatus).toBe('passed');
  });

  it('distinguishes executed and unexecuted test cases and handles empty runs', () => {
    const base = buildDataset({ projects: ['only'] });
    const partial: ReportDataset = {
      ...base,
      results: base.results.slice(0, 1),
      executions: base.executions.map((execution) => ({
        ...execution,
        resultIds: [at(base.results, 0).id],
      })),
    };
    const summary = computeReportSummary(partial, {});
    expect(summary.testCases).toEqual({ total: 3, executed: 1, notExecuted: 2 });

    const empty = computeReportSummary({ ...partial, results: [] }, {});
    expect(empty.overallStatus).toBe('empty');
    expect(empty.results.passRate).toBeNull();
  });

  it('omits browser groups and duration when the data does not provide them', () => {
    const base = buildDataset();
    const summary = computeReportSummary(
      {
        ...base,
        results: base.results.map(({ browser: _browser, ...result }) => result),
        executions: base.executions.map(({ durationMs: _duration, ...execution }) => execution),
      },
      {},
    );
    expect(summary.byBrowser).toEqual([]);
    expect(summary.durationMs).toBeNull();
  });

  it('counts available and linked attachments as available', () => {
    const summary = computeReportSummary(buildDataset(), {
      a: { status: 'available' },
      b: { status: 'linked' },
      c: { status: 'missing' },
    });
    expect(summary.attachments).toEqual({ total: 3, available: 2 });
  });
});

describe('computeFailureGroups', () => {
  it('groups failing results by error name and first message line', () => {
    const groups = computeFailureGroups(buildDataset());
    expect(groups).toHaveLength(1);
    expect(groups[0]?.signature).toBe('AssertionError: Expected total to be $90');
    expect(groups[0]?.resultIds).toEqual(['res-2-chromium', 'res-2-firefox']);
  });

  it('does not repeat the error name when the message already starts with it', () => {
    const base = buildDataset({ tests: 3, projects: ['only'] });
    const dataset: ReportDataset = {
      ...base,
      results: base.results.map((result) => ({
        ...result,
        attempts: result.attempts.map((attempt) => ({
          ...attempt,
          errors: (attempt.errors ?? []).map((error) => ({
            ...error,
            name: 'Error',
            message: 'Error: boom\nmore',
          })),
        })),
      })),
    };
    expect(computeFailureGroups(dataset)[0]?.signature).toBe('Error: boom');
  });

  it('truncates long signatures with a real ellipsis', () => {
    const base = buildDataset();
    const dataset = {
      ...base,
      results: base.results.map((result) => ({
        ...result,
        attempts: result.attempts.map((attempt) => ({
          ...attempt,
          errors: (attempt.errors ?? []).map((error) => ({ ...error, message: 'x'.repeat(400) })),
        })),
      })),
    };
    const signature = computeFailureGroups(dataset)[0]?.signature ?? '';
    expect(signature).toHaveLength(301);
    expect(signature.endsWith('x\u2026')).toBe(true);
  });
});
