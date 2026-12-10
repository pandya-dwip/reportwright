import type { TestStatus } from '../core/models/common.js';
import type { ReportDataset } from '../core/models/report-dataset.js';
import type { TestCase } from '../core/models/test-case.js';
import type { TestResult } from '../core/models/test-result.js';
import type {
  DiscoveryCoverage,
  FailureGroup,
  ReportAssetInfo,
  ReportSummary,
  ResultGroupSummary,
} from './types.js';

const STATUSES: readonly TestStatus[] = [
  'passed',
  'failed',
  'timedOut',
  'interrupted',
  'skipped',
  'expectedFailure',
  'unknown',
];

const NOT_PASSING = new Set<TestStatus>(['failed', 'timedOut', 'interrupted']);

function emptyCounts(): Record<TestStatus, number> {
  return Object.fromEntries(STATUSES.map((status) => [status, 0])) as Record<TestStatus, number>;
}

/** A result is flaky when its final status is `passed` after at least one non-passing attempt. */
export function isFlakyResult(result: TestResult): boolean {
  return (
    result.status === 'passed' && result.attempts.some((attempt) => NOT_PASSING.has(attempt.status))
  );
}

/** Results that did not pass: failed, timed out, or interrupted. */
export function isFailingResult(result: TestResult): boolean {
  return NOT_PASSING.has(result.status);
}

function groupBy(
  results: readonly TestResult[],
  keyOf: (result: TestResult) => string | undefined,
): ResultGroupSummary[] {
  const groups = new Map<
    string,
    { counts: Record<TestStatus, number>; total: number; flaky: number }
  >();
  for (const result of results) {
    const key = keyOf(result);
    if (key === undefined) {
      continue;
    }
    let group = groups.get(key);
    if (group === undefined) {
      group = { counts: emptyCounts(), total: 0, flaky: 0 };
      groups.set(key, group);
    }
    group.counts[result.status] += 1;
    group.total += 1;
    if (isFlakyResult(result)) {
      group.flaky += 1;
    }
  }
  return [...groups.entries()]
    .map(([name, group]) => ({
      name,
      total: group.total,
      counts: group.counts,
      flaky: group.flaky,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** `true` for test cases found by static discovery, whether or not they were executed. */
export function isDiscoveredTestCase(testCase: TestCase): boolean {
  const source = testCase.discovery?.discoverySource;
  return source === 'static' || source === 'hybrid';
}

function discoveryCoverage(
  dataset: ReportDataset,
  executedTestCaseIds: ReadonlySet<string>,
): DiscoveryCoverage {
  let discovered = 0;
  let executed = 0;
  let executedNotDiscovered = 0;
  for (const testCase of dataset.testCases) {
    const ran = executedTestCaseIds.has(testCase.id);
    if (isDiscoveredTestCase(testCase)) {
      discovered += 1;
      executed += ran ? 1 : 0;
    } else if (ran) {
      executedNotDiscovered += 1;
    }
  }
  return {
    discovered,
    executed,
    unexecuted: discovered - executed,
    coverage: discovered > 0 ? executed / discovered : null,
    executedNotDiscovered,
  };
}

/** Computes the report's aggregate metrics from a validated dataset. */
export function computeReportSummary(
  dataset: ReportDataset,
  assets: Readonly<Record<string, ReportAssetInfo>>,
): ReportSummary {
  const counts = emptyCounts();
  let flaky = 0;
  let retries = 0;
  const executedTestCaseIds = new Set<string>();
  for (const result of dataset.results) {
    counts[result.status] += 1;
    retries += result.retryCount;
    executedTestCaseIds.add(result.testCaseId);
    if (isFlakyResult(result)) {
      flaky += 1;
    }
  }

  const total = dataset.results.length;
  const denominator = total - counts.skipped;
  const passRate = denominator > 0 ? (counts.passed + counts.expectedFailure) / denominator : null;

  const durations = dataset.executions.map((execution) => execution.durationMs);
  const durationMs =
    durations.length > 0 && durations.every((value) => value !== undefined)
      ? durations.reduce<number>((sum, value) => sum + value, 0)
      : null;

  const assetInfos = Object.values(assets);
  const globalErrors = dataset.globalErrors?.length ?? 0;

  const overallStatus: ReportSummary['overallStatus'] =
    counts.interrupted > 0
      ? 'interrupted'
      : counts.failed > 0 || counts.timedOut > 0 || globalErrors > 0
        ? 'failed'
        : total === 0
          ? 'empty'
          : 'passed';

  return {
    overallStatus,
    testCases: {
      total: dataset.testCases.length,
      executed: executedTestCaseIds.size,
      notExecuted: dataset.testCases.filter((testCase) => !executedTestCaseIds.has(testCase.id))
        .length,
    },
    results: { total, counts, flaky, retries, passRate },
    durationMs,
    attachments: {
      total: assetInfos.length,
      available: assetInfos.filter(
        (info) => info.status === 'available' || info.status === 'linked',
      ).length,
    },
    globalErrors,
    discovery:
      dataset.discovery !== undefined ? discoveryCoverage(dataset, executedTestCaseIds) : null,
    byProject: groupBy(dataset.results, (result) => result.projectName ?? '(no project)'),
    byBrowser: groupBy(dataset.results, (result) => result.browser?.name),
  };
}

function failureSignature(result: TestResult): string {
  const failingAttempts = result.attempts.filter((attempt) => NOT_PASSING.has(attempt.status));
  const error = failingAttempts.at(-1)?.errors?.[0];
  if (error === undefined) {
    return `(no error details) Â· ${result.status}`;
  }
  const firstLine = (error.message.split('\n').find((line) => line.trim().length > 0) ?? '').trim();
  // Messages often already start with the error name ("Error: â€¦"); avoid repeating it.
  const prefix =
    error.name !== undefined && !firstLine.startsWith(`${error.name}:`) ? `${error.name}: ` : '';
  const signature = `${prefix}${firstLine}`;
  return signature.length > 300 ? `${signature.slice(0, 300)}â€¦` : signature;
}

/**
 * Groups failing results whose last failing attempt has the same error name and first message line.
 * This is a text-matching heuristic, not root-cause detection. Groups are ordered by size.
 */
export function computeFailureGroups(dataset: ReportDataset): FailureGroup[] {
  const groups = new Map<string, string[]>();
  for (const result of dataset.results) {
    if (!isFailingResult(result)) {
      continue;
    }
    const signature = failureSignature(result);
    const ids = groups.get(signature) ?? [];
    ids.push(result.id);
    groups.set(signature, ids);
  }
  return [...groups.entries()]
    .map(([signature, resultIds], index) => ({
      key: `group-${String(index + 1)}`,
      signature,
      resultIds,
    }))
    .sort(
      (a, b) => b.resultIds.length - a.resultIds.length || a.signature.localeCompare(b.signature),
    );
}
