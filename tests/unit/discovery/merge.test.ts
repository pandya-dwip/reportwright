import { describe, expect, it } from 'vitest';

import {
  mergeDiscoveryResult,
  validateReportDataset,
  type DiscoveryResult,
  type ReportDataset,
  type TestCase,
  type TestSuite,
} from '../../../src/index.js';
import { at, buildDataset } from '../../fixtures/report-dataset.js';

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function discoveredCopy(testCase: TestCase, suiteId: string): TestCase {
  return {
    id: testCase.id,
    stableId: testCase.id,
    title: testCase.title,
    fullTitle: testCase.fullTitle,
    filePath: `/repo/${testCase.relativeFilePath ?? ''}`,
    ...(testCase.relativeFilePath !== undefined
      ? { relativeFilePath: testCase.relativeFilePath }
      : {}),
    language: testCase.language,
    framework: testCase.framework,
    suiteHierarchy: testCase.suiteHierarchy,
    suiteId,
    tags: [],
    sourceLocation: { line: 99, column: 1 },
    discovery: { discoverySource: 'static', adapterId: 'playwright', sourceAvailable: true },
  };
}

/** Discovery that found every executed test of the fixture plus two tests that never ran. */
function discoveryFor(dataset: ReportDataset): DiscoveryResult {
  const fileSuite: TestSuite = {
    id: 'static-file',
    title: 'tests/cart.spec.ts',
    childSuiteIds: ['static-cart'],
    testCaseIds: [],
    framework: 'custom',
    language: 'typescript',
  };
  const cartSuite: TestSuite = {
    id: 'static-cart',
    title: 'Cart',
    parentSuiteId: 'static-file',
    childSuiteIds: [],
    testCaseIds: [],
    framework: 'custom',
    language: 'typescript',
  };
  const otherFile: TestSuite = {
    id: 'static-other',
    title: 'tests/other.spec.ts',
    childSuiteIds: [],
    testCaseIds: ['new-2'],
    framework: 'custom',
    language: 'typescript',
  };
  const executed = dataset.testCases.map((testCase) => discoveredCopy(testCase, 'static-cart'));
  const neverRun = (id: string, title: string, suiteId: string, file: string): TestCase => ({
    ...discoveredCopy(at(dataset.testCases, 0), suiteId),
    id,
    stableId: id,
    title,
    fullTitle: suiteId === 'static-cart' ? `Cart > ${title}` : title,
    suiteHierarchy: suiteId === 'static-cart' ? ['Cart'] : [],
    relativeFilePath: file,
  });
  const added = [
    neverRun('new-1', 'applies voucher', 'static-cart', 'tests/cart.spec.ts'),
    neverRun('new-2', 'exports invoice', 'static-other', 'tests/other.spec.ts'),
  ];
  const testCases = [...executed, ...added];
  return {
    rootDir: '.',
    rootPath: '/repo',
    scope: 'workspace',
    adapters: [],
    startedAt: '2026-12-10T10:00:00.000Z',
    durationMs: 5,
    summary: {
      filesScanned: 2,
      filesExcluded: 0,
      directoriesExcluded: 0,
      filesUnsupported: 0,
      filesOutOfScope: 0,
      filesSkipped: 0,
      filesInspected: 2,
      filesParsed: 2,
      filesWithParseErrors: 0,
      filesWithTests: 2,
      testsDiscovered: testCases.length,
      suitesDiscovered: 3,
    },
    diagnostics: [],
    omittedDiagnostics: 0,
    testCases,
    suites: [
      fileSuite,
      { ...cartSuite, testCaseIds: testCases.slice(0, -1).map((testCase) => testCase.id) },
      otherFile,
    ],
  };
}

describe('mergeDiscoveryResult', () => {
  it('adds unexecuted tests, marks matches as hybrid, and preserves all execution data', () => {
    const dataset = deepFreeze(buildDataset({ tests: 3, projects: ['chromium', 'firefox'] }));
    const discovery = deepFreeze(discoveryFor(dataset));
    const merged = mergeDiscoveryResult(dataset, discovery);

    expect(validateReportDataset(merged)).toMatchObject({ valid: true, warnings: [] });
    expect(merged.results).toBe(dataset.results); // results, attempts, errors, steps untouched
    expect(merged.executions).toBe(dataset.executions);
    expect(merged.testCases.map((testCase) => testCase.id)).toEqual([
      'tc-0',
      'tc-1',
      'tc-2',
      'new-1',
      'new-2',
    ]);
    const sources = merged.testCases.map((testCase) => testCase.discovery?.discoverySource);
    expect(sources).toEqual(['hybrid', 'hybrid', 'hybrid', 'static', 'static']);
    // No fabricated results for discovered-only tests.
    const withResults = new Set(merged.results.map((result) => result.testCaseId));
    expect(withResults.has('new-1') || withResults.has('new-2')).toBe(false);

    // Execution wins: location, tags, and the rest stay as executed.
    const original = at(dataset.testCases, 0);
    const hybrid = at(merged.testCases, 0);
    expect(hybrid).toMatchObject({
      sourceLocation: original.sourceLocation,
      tags: original.tags,
      suiteId: original.suiteId,
      filePath: '/repo/tests/cart.spec.ts', // filled in: execution had none
    });

    // Only suites leading to discovered-only tests are added, listing only those tests.
    const added = merged.suites.slice(dataset.suites.length);
    expect(added.map((suite) => [suite.id, suite.testCaseIds, suite.childSuiteIds])).toEqual([
      ['static-file', [], ['static-cart']],
      ['static-cart', ['new-1'], []],
      ['static-other', ['new-2'], []],
    ]);
    expect(merged.discovery).toMatchObject({ rootDir: '.', summary: { testsDiscovered: 5 } });
    expect(merged.discovery).not.toHaveProperty('rootPath');
    expect(merged.discovery).not.toHaveProperty('testCases');
  });

  it('keeps executed tests that discovery did not find and is deterministic', () => {
    const dataset = buildDataset({ tests: 3 });
    const discovery = discoveryFor(dataset);
    const partial: DiscoveryResult = {
      ...discovery,
      testCases: discovery.testCases.filter((testCase) => testCase.id !== 'tc-2'),
    };
    const first = mergeDiscoveryResult(dataset, partial);
    const second = mergeDiscoveryResult(dataset, partial);
    expect(second).toEqual(first);
    expect(first.testCases.find((testCase) => testCase.id === 'tc-2')?.discovery).toBeUndefined();
    expect(first.results).toHaveLength(dataset.results.length);
  });

  it('reports identity conflicts and keeps the executed test unchanged', () => {
    const dataset = buildDataset({ tests: 1 });
    const discovery = discoveryFor(dataset);
    const conflicting: DiscoveryResult = {
      ...discovery,
      testCases: discovery.testCases.map((testCase) =>
        testCase.id === 'tc-0' ? { ...testCase, fullTitle: 'Something else' } : testCase,
      ),
    };
    const merged = mergeDiscoveryResult(dataset, conflicting);
    expect(merged.testCases[0]).toBe(dataset.testCases[0]);
    expect(merged.discovery?.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'IDENTITY_CONFLICT',
      'NO_IDENTITY_MATCHES',
    ]);
  });

  it('works for a dataset with no executions at all (discovery only)', () => {
    const empty = { ...buildDataset({ tests: 0 }), suites: [] };
    const discovery = discoveryFor(buildDataset({ tests: 2 }));
    const merged = mergeDiscoveryResult(empty, discovery);
    expect(merged.testCases).toHaveLength(4);
    expect(merged.results).toEqual([]);
    expect(
      merged.testCases.every((testCase) => testCase.discovery?.discoverySource === 'static'),
    ).toBe(true);
  });
});
