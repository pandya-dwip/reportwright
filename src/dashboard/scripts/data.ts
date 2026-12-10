import type { Attachment } from '../../core/models/attachment.js';
import type { TestStatus } from '../../core/models/common.js';
import type { TestAttempt } from '../../core/models/test-attempt.js';
import type { TestCase } from '../../core/models/test-case.js';
import type { TestExecution } from '../../core/models/test-execution.js';
import type { TestResult } from '../../core/models/test-result.js';
import type { TestSuite } from '../../core/models/test-suite.js';
import { isDiscoveredTestCase, isFlakyResult } from '../../generator/summary.js';
import type { ReportAssetInfo, ReportDocument } from '../../generator/types.js';
import { severityRank } from './format.js';

export interface TestCaseEntry {
  readonly testCase: TestCase;
  readonly results: readonly TestResult[];
  /** Most severe result status, or `undefined` when the test case was not executed. */
  readonly worstStatus: TestStatus | undefined;
  readonly flaky: boolean;
  /** Found by static discovery (whether or not it was executed). */
  readonly discovered: boolean;
  readonly durationMs: number;
  readonly searchText: string;
  readonly projects: ReadonlySet<string>;
  readonly browsers: ReadonlySet<string>;
}

export interface AttachmentEntry {
  readonly attachment: Attachment;
  readonly asset: ReportAssetInfo;
  readonly result: TestResult;
  readonly attempt: TestAttempt;
  readonly testCase: TestCase | undefined;
}

export interface ReportIndex {
  readonly doc: ReportDocument;
  readonly testCases: readonly TestCaseEntry[];
  readonly testCaseById: ReadonlyMap<string, TestCaseEntry>;
  readonly resultById: ReadonlyMap<string, TestResult>;
  readonly suiteById: ReadonlyMap<string, TestSuite>;
  readonly executionById: ReadonlyMap<string, TestExecution>;
  readonly attachments: readonly AttachmentEntry[];
  readonly projects: readonly string[];
  readonly browsers: readonly string[];
  readonly tags: readonly string[];
  readonly languages: readonly string[];
  readonly frameworks: readonly string[];
}

const UNAVAILABLE_ASSET: ReportAssetInfo = {
  status: 'metadata-only',
  message: 'No availability information was recorded for this attachment.',
};

/** Reads the report document embedded in `index.html` (a non-executable JSON script block). */
export function loadDocument(): ReportDocument {
  const element = document.getElementById('reportwright-data');
  if (element?.textContent == null) {
    throw new Error('Report data is missing from this page.');
  }
  return JSON.parse(element.textContent) as ReportDocument;
}

export function assetFor(index: ReportIndex, attachmentId: string): ReportAssetInfo {
  return index.doc.assets[attachmentId] ?? UNAVAILABLE_ASSET;
}

/** Builds lookup tables once so pages never rescan the dataset. */
export function buildIndex(doc: ReportDocument): ReportIndex {
  const { dataset } = doc;
  const resultsByTestCase = new Map<string, TestResult[]>();
  const resultById = new Map<string, TestResult>();
  const projects = new Set<string>();
  const browsers = new Set<string>();
  const tags = new Set<string>();
  const languages = new Set<string>();
  const frameworks = new Set<string>();

  for (const result of dataset.results) {
    resultById.set(result.id, result);
    const list = resultsByTestCase.get(result.testCaseId) ?? [];
    list.push(result);
    resultsByTestCase.set(result.testCaseId, list);
    if (result.projectName !== undefined) {
      projects.add(result.projectName);
    }
    if (result.browser !== undefined) {
      browsers.add(result.browser.name);
    }
  }

  const testCases: TestCaseEntry[] = dataset.testCases.map((testCase) => {
    const results = (resultsByTestCase.get(testCase.id) ?? []).sort((a, b) =>
      (a.projectName ?? '').localeCompare(b.projectName ?? ''),
    );
    let worstStatus: TestStatus | undefined;
    for (const result of results) {
      if (worstStatus === undefined || severityRank(result.status) < severityRank(worstStatus)) {
        worstStatus = result.status;
      }
    }
    for (const tag of testCase.tags) {
      tags.add(tag);
    }
    languages.add(testCase.language);
    frameworks.add(testCase.framework);
    return {
      testCase,
      results,
      worstStatus,
      flaky: results.some(isFlakyResult),
      discovered: isDiscoveredTestCase(testCase),
      durationMs: results.reduce((sum, result) => sum + result.durationMs, 0),
      searchText: [testCase.fullTitle, testCase.relativeFilePath ?? testCase.filePath ?? '']
        .join('\n')
        .toLowerCase(),
      projects: new Set(results.flatMap((result) => result.projectName ?? [])),
      browsers: new Set(results.flatMap((result) => result.browser?.name ?? [])),
    };
  });

  const testCaseById = new Map(testCases.map((entry) => [entry.testCase.id, entry]));

  const attachments: AttachmentEntry[] = [];
  for (const result of dataset.results) {
    for (const attempt of result.attempts) {
      for (const attachment of attempt.attachments ?? []) {
        attachments.push({
          attachment,
          asset: doc.assets[attachment.id] ?? UNAVAILABLE_ASSET,
          result,
          attempt,
          testCase: testCaseById.get(result.testCaseId)?.testCase,
        });
      }
    }
  }

  return {
    doc,
    testCases,
    testCaseById,
    resultById,
    suiteById: new Map(dataset.suites.map((suite) => [suite.id, suite])),
    executionById: new Map(dataset.executions.map((execution) => [execution.id, execution])),
    attachments,
    projects: [...projects].sort(),
    browsers: [...browsers].sort(),
    tags: [...tags].sort(),
    languages: [...languages].sort(),
    frameworks: [...frameworks].sort(),
  };
}
