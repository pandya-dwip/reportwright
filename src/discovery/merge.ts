import type { DiscoveryDiagnostic } from '../core/models/discovery.js';
import type { ReportDataset } from '../core/models/report-dataset.js';
import type { TestCase } from '../core/models/test-case.js';
import type { DiscoveryResult } from './types.js';

/** Adds discovery data to an executed test case without replacing anything execution recorded. */
function markDiscovered(executed: TestCase, discovered: TestCase): TestCase {
  return {
    ...executed,
    ...(executed.filePath === undefined && discovered.filePath !== undefined
      ? { filePath: discovered.filePath }
      : {}),
    ...(executed.relativeFilePath === undefined && discovered.relativeFilePath !== undefined
      ? { relativeFilePath: discovered.relativeFilePath }
      : {}),
    ...(executed.sourceLocation === undefined && discovered.sourceLocation !== undefined
      ? { sourceLocation: discovered.sourceLocation }
      : {}),
    // Formats without tags (such as JUnit XML) take the tags found in source.
    ...(executed.tags.length === 0 && discovered.tags.length > 0 ? { tags: discovered.tags } : {}),
    discovery: {
      ...discovered.discovery,
      ...executed.discovery,
      discoverySource: 'hybrid',
      sourceAvailable: true,
    },
  };
}

/**
 * Merges a static discovery result into an execution dataset and returns a new dataset; neither
 * input is modified.
 *
 * - Test cases are matched by their stable ID (the same canonical identity used during execution).
 *   Matches keep every execution field and gain `discovery.discoverySource: 'hybrid'`.
 * - Discovered tests without a match are added with `discoverySource: 'static'` and no results:
 *   they are reported as not executed, never as passed, failed, or skipped.
 * - Executed tests that discovery did not find keep `discoverySource: 'execution'`.
 * - Results, attempts, errors, steps, attachments, and executions are carried over untouched.
 */
export function mergeDiscoveryResult(
  dataset: ReportDataset,
  discovery: DiscoveryResult,
): ReportDataset {
  const {
    testCases: discovered,
    suites: discoveredSuites,
    rootPath: _rootPath,
    ...run
  } = discovery;
  const diagnostics: DiscoveryDiagnostic[] = [...run.diagnostics];
  const discoveredById = new Map(discovered.map((testCase) => [testCase.id, testCase]));
  const executedIds = new Set(dataset.testCases.map((testCase) => testCase.id));

  let matched = 0;
  const testCases = dataset.testCases.map((testCase) => {
    const match = discoveredById.get(testCase.id);
    if (match === undefined) {
      return testCase;
    }
    if (
      match.fullTitle !== testCase.fullTitle ||
      (testCase.relativeFilePath !== undefined &&
        match.relativeFilePath !== testCase.relativeFilePath)
    ) {
      diagnostics.push({
        code: 'IDENTITY_CONFLICT',
        severity: 'warning',
        message: `Discovered test "${match.fullTitle}" has the same ID as executed test "${testCase.fullTitle}" but a different title or file; the executed test was kept unchanged.`,
        ...(match.relativeFilePath !== undefined
          ? { relativeFilePath: match.relativeFilePath }
          : {}),
      });
      return testCase;
    }
    matched += 1;
    return markDiscovered(testCase, match);
  });

  if (matched === 0 && discovered.length > 0 && dataset.testCases.length > 0) {
    diagnostics.push({
      code: 'NO_IDENTITY_MATCHES',
      severity: 'warning',
      message:
        'None of the discovered tests matched an executed test. Test identity uses paths relative to the discovery root, so check that discovery.rootDir is the directory execution paths are relative to.',
    });
  }

  const staticOnly = discovered.filter((testCase) => !executedIds.has(testCase.id));
  const staticOnlyIds = new Set(staticOnly.map((testCase) => testCase.id));
  // Keep only discovery suites on the path to a discovered-only test, so no test is listed twice.
  const suiteById = new Map(discoveredSuites.map((suite) => [suite.id, suite]));
  const keptSuiteIds = new Set<string>();
  for (const testCase of staticOnly) {
    for (
      let suiteId = testCase.suiteId;
      suiteId !== undefined && !keptSuiteIds.has(suiteId);
      suiteId = suiteById.get(suiteId)?.parentSuiteId
    ) {
      keptSuiteIds.add(suiteId);
    }
  }
  const suites = discoveredSuites
    .filter((suite) => keptSuiteIds.has(suite.id))
    .map((suite) => ({
      ...suite,
      childSuiteIds: suite.childSuiteIds.filter((id) => keptSuiteIds.has(id)),
      testCaseIds: suite.testCaseIds.filter((id) => staticOnlyIds.has(id)),
    }));

  return {
    ...dataset,
    testCases: [...testCases, ...staticOnly],
    suites: [...dataset.suites, ...suites],
    discovery: { ...run, diagnostics },
  };
}
