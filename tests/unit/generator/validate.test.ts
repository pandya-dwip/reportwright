import { describe, expect, it } from 'vitest';

import { validateReportDataset, type ReportDataset } from '../../../src/index.js';
import { at, buildDataset, withResult } from '../../fixtures/report-dataset.js';

const codes = (issues: readonly { code: string }[]): string[] => issues.map((issue) => issue.code);

describe('validateReportDataset', () => {
  it('accepts a consistent dataset without modifying it', () => {
    const dataset = Object.freeze(buildDataset());
    const snapshot = JSON.stringify(dataset);
    const result = validateReportDataset(dataset);
    expect(result).toEqual({ valid: true, errors: [], warnings: [] });
    expect(JSON.stringify(dataset)).toBe(snapshot);
  });

  it('accepts datasets without optional metadata', () => {
    const base = buildDataset({ tests: 1, projects: ['only'] });
    const { globalErrors: _globalErrors, diagnostics: _diagnostics, ...rest } = base;
    const minimal: ReportDataset = {
      ...rest,
      results: rest.results.map(
        ({ browser: _browser, projectName: _project, ...result }) => result,
      ),
      testCases: rest.testCases.map(
        ({ sourceLocation: _loc, relativeFilePath: _path, ...testCase }) => testCase,
      ),
    };
    expect(validateReportDataset(minimal).valid).toBe(true);
  });

  it('reports results that reference unknown test cases and executions', () => {
    const dataset = withResult(buildDataset(), 0, (result) => ({
      ...result,
      testCaseId: 'missing-case',
      executionId: 'missing-exec',
    }));
    const result = validateReportDataset(dataset);
    expect(result.valid).toBe(false);
    expect(codes(result.errors)).toEqual(
      expect.arrayContaining(['RESULT_UNKNOWN_TEST_CASE', 'RESULT_UNKNOWN_EXECUTION']),
    );
    expect(result.errors.find((issue) => issue.code === 'RESULT_UNKNOWN_TEST_CASE')?.path).toBe(
      'results[id=res-0-chromium].testCaseId',
    );
  });

  it('reports duplicate ids and missing ids as errors', () => {
    const base = buildDataset();
    const first = base.testCases[0];
    if (first === undefined) {
      throw new Error('fixture');
    }
    const dataset: ReportDataset = {
      ...base,
      testCases: [...base.testCases, first, { ...first, id: '' }],
    };
    expect(codes(validateReportDataset(dataset).errors)).toEqual(['DUPLICATE_ID', 'MISSING_ID']);
  });

  it('reports inconsistent suite hierarchies', () => {
    const base = buildDataset();
    const dataset: ReportDataset = {
      ...base,
      suites: [
        { ...at(base.suites, 0), childSuiteIds: ['suite-file', 'suite-ghost'] },
        {
          ...at(base.suites, 1),
          parentSuiteId: 'suite-other',
          testCaseIds: ['tc-0', 'tc-unknown'],
        },
        {
          id: 'suite-other',
          title: 'Other',
          childSuiteIds: [],
          testCaseIds: [],
          framework: 'custom',
          language: 'typescript',
        },
      ],
    };
    expect(codes(validateReportDataset(dataset).errors)).toEqual(
      expect.arrayContaining([
        'SUITE_UNKNOWN_CHILD',
        'SUITE_PARENT_MISMATCH',
        'SUITE_UNKNOWN_TEST_CASE',
      ]),
    );
  });

  it('detects suite cycles', () => {
    const base = buildDataset();
    const dataset: ReportDataset = {
      ...base,
      suites: [
        {
          id: 'a',
          title: 'A',
          parentSuiteId: 'b',
          childSuiteIds: ['b'],
          testCaseIds: [],
          framework: 'x',
          language: 'typescript',
        },
        {
          id: 'b',
          title: 'B',
          parentSuiteId: 'a',
          childSuiteIds: ['a'],
          testCaseIds: [],
          framework: 'x',
          language: 'typescript',
        },
      ],
      testCases: base.testCases.map(({ suiteId: _suite, ...testCase }) => testCase),
    };
    expect(codes(validateReportDataset(dataset).errors)).toContain('SUITE_CYCLE');
  });

  it('rejects unsupported schema versions', () => {
    const base = buildDataset();
    const result = validateReportDataset({
      ...base,
      metadata: { ...base.metadata, schemaVersion: '2.0.0' },
    });
    expect(codes(result.errors)).toEqual(['UNSUPPORTED_SCHEMA_VERSION']);
    expect(
      validateReportDataset({ ...base, metadata: { ...base.metadata, schemaVersion: '1.4.2' } })
        .valid,
    ).toBe(true);
  });

  it('rejects invalid statuses and duplicate attempt numbers', () => {
    const dataset = withResult(buildDataset(), 1, (result) => ({
      ...result,
      status: 'exploded' as never,
      attempts: [at(result.attempts, 0), at(result.attempts, 0)],
    }));
    expect(codes(validateReportDataset(dataset).errors)).toEqual([
      'INVALID_STATUS',
      'DUPLICATE_ATTEMPT',
    ]);
  });

  it('reports non-fatal problems as warnings', () => {
    const base = buildDataset();
    const execution = at(base.executions, 0);
    const dataset: ReportDataset = withResult(
      {
        ...base,
        executions: [
          { ...execution, resultIds: [...execution.resultIds, at(execution.resultIds, 0)] },
        ],
      },
      0,
      (result) => ({ ...result, retryCount: 5, durationMs: -1 }),
    );
    const result = validateReportDataset(dataset);
    expect(result.valid).toBe(true);
    expect(codes(result.warnings)).toEqual(
      expect.arrayContaining(['DUPLICATE_REFERENCE', 'RETRY_COUNT_MISMATCH', 'INVALID_DURATION']),
    );
  });

  it('rejects non-object input', () => {
    expect(validateReportDataset(null).valid).toBe(false);
    expect(validateReportDataset({ metadata: {} }).errors.length).toBeGreaterThan(3);
  });
});
