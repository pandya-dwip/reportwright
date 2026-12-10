import type {
  Attachment,
  ReportDataset,
  TestAttempt,
  TestCase,
  TestResult,
  TestStatus,
  TestSuite,
} from '../../src/index.js';
import { CURRENT_REPORT_SCHEMA_VERSION } from '../../src/index.js';

export interface DatasetOptions {
  /** Number of logical test cases (default 3). */
  readonly tests?: number;
  readonly projects?: readonly string[];
  /** Attachments added to the first attempt of the first result. */
  readonly attachments?: readonly Attachment[];
  /** Status for test index `i` (default: passed / failed-then-passed / failed cycling). */
  readonly statusFor?: (index: number) => readonly TestStatus[];
}

const START = Date.parse('2026-12-10T10:00:00.000Z');

function attempt(
  number: number,
  status: TestStatus,
  attachments?: readonly Attachment[],
): TestAttempt {
  const failing = status === 'failed' || status === 'timedOut';
  return {
    attemptNumber: number,
    status,
    rawStatus: status,
    durationMs: 100 * number,
    startedAt: new Date(START + number * 1000).toISOString(),
    finishedAt: new Date(START + number * 1000 + 100).toISOString(),
    errors: failing
      ? [
          {
            name: 'AssertionError',
            message: `Expected total to be $90\nReceived: $100`,
            expected: '$90',
            actual: '$100',
            stack: 'AssertionError: Expected total\n    at cart.spec.ts:12:5',
          },
        ]
      : [],
    steps: [
      {
        id: `step-${String(number)}`,
        title: 'Open cart',
        category: 'test.step',
        durationMs: 40,
        status: failing ? 'failed' : 'passed',
        steps: [
          {
            id: `step-${String(number)}.1`,
            title: 'Click checkout',
            category: 'pw:api',
            durationMs: 10,
            status: 'passed',
            parentStepId: `step-${String(number)}`,
          },
        ],
      },
    ],
    ...(attachments !== undefined ? { attachments } : {}),
    workerIndex: 0,
  };
}

/**
 * Builds a framework-neutral, referentially consistent `ReportDataset`
 * (one execution, one file suite, N tests × projects).
 */
export function buildDataset(options: DatasetOptions = {}): ReportDataset {
  const count = options.tests ?? 3;
  const projects = options.projects ?? ['chromium', 'firefox'];
  const statusFor =
    options.statusFor ??
    ((index: number): readonly TestStatus[] =>
      index % 3 === 0 ? ['passed'] : index % 3 === 1 ? ['failed', 'passed'] : ['failed', 'failed']);

  const testCases: TestCase[] = [];
  const results: TestResult[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = `tc-${String(index)}`;
    testCases.push({
      id,
      title: `checks cart total ${String(index)}`,
      fullTitle: `Cart > checks cart total ${String(index)}`,
      relativeFilePath: 'tests/cart.spec.ts',
      language: 'typescript',
      framework: 'custom',
      suiteHierarchy: ['Cart'],
      suiteId: 'suite-file',
      tags: index % 2 === 0 ? ['@smoke'] : [],
      sourceLocation: { filePath: 'tests/cart.spec.ts', line: 10 + index, column: 3 },
    });
    for (const project of projects) {
      const statuses = statusFor(index);
      const attempts = statuses.map((status, position) =>
        attempt(
          position + 1,
          status,
          index === 0 && project === projects[0] && position === 0
            ? options.attachments
            : undefined,
        ),
      );
      results.push({
        id: `res-${String(index)}-${project}`,
        testCaseId: id,
        executionId: 'exec-1',
        projectName: project,
        browser: { name: project },
        status: statuses.at(-1) ?? 'unknown',
        durationMs: attempts.reduce((sum, item) => sum + item.durationMs, 0),
        startedAt: attempts[0]?.startedAt ?? new Date(START).toISOString(),
        retryCount: attempts.length - 1,
        attempts,
      });
    }
  }

  const suites: TestSuite[] = [
    {
      id: 'suite-root',
      title: 'Root',
      childSuiteIds: ['suite-file'],
      testCaseIds: [],
      framework: 'custom',
      language: 'typescript',
    },
    {
      id: 'suite-file',
      title: 'tests/cart.spec.ts',
      parentSuiteId: 'suite-root',
      childSuiteIds: [],
      testCaseIds: testCases.map((testCase) => testCase.id),
      framework: 'custom',
      language: 'typescript',
    },
  ];

  return {
    metadata: {
      reportId: 'rep-1',
      reportTitle: 'Cart Suite',
      projectName: 'shop',
      packageVersion: '0.1.0',
      generatedAt: new Date(START).toISOString(),
      executionIds: ['exec-1'],
      schemaVersion: CURRENT_REPORT_SCHEMA_VERSION,
    },
    executions: [
      {
        id: 'exec-1',
        projectName: 'shop',
        projects: [...projects],
        reportTitle: 'Cart Suite',
        startedAt: new Date(START).toISOString(),
        durationMs: 5000,
        operatingSystem: { platform: 'linux', arch: 'x64' },
        runtime: { name: 'node', version: '22.0.0' },
        framework: { id: 'custom', name: 'Custom Runner', version: '2.0.0' },
        resultIds: results.map((result) => result.id),
      },
    ],
    testCases,
    suites,
    results,
    globalErrors: [],
    diagnostics: [],
  };
}

/** Shallow helper to replace one result immutably. */
export function withResult(
  dataset: ReportDataset,
  index: number,
  patch: (result: TestResult) => TestResult,
): ReportDataset {
  return {
    ...dataset,
    results: dataset.results.map((result, position) =>
      position === index ? patch(result) : result,
    ),
  };
}

/** Index into a fixture array, failing loudly instead of returning `undefined`. */
export function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`Fixture has no item at index ${String(index)}.`);
  }
  return item;
}
