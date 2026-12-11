import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { resolveConfig } from '../../core/config/resolve.js';
import type { ReportWrightUserConfig } from '../../core/config/types.js';
import { normalizeRelativePath } from '../../core/identity/normalize-path.js';
import type { CollectionDiagnostic, ReportDataset } from '../../core/models/report-dataset.js';
import type { TestCase } from '../../core/models/test-case.js';
import { createReportMetadata } from '../../core/schema/version.js';
import { REPORTWRIGHT_VERSION } from '../../core/version.js';
import { pytestDiscoveryAdapter } from '../../discovery/adapters/pytest.js';
import { BUILT_IN_DISCOVERY_ADAPTERS, discoverTests } from '../../discovery/discover.js';
import { mergeDiscoveryResult } from '../../discovery/merge.js';
import { isInside } from '../../discovery/scanner.js';
import type { DiscoveryResult } from '../../discovery/types.js';
import { convertPytestJUnit } from './junit.js';

/** Options for `importPytestResults()`; also accepts the standard ReportWright configuration. */
export interface ImportPytestResultsOptions extends ReportWrightUserConfig {
  /** Path to the JUnit XML written by `pytest --junitxml=...`, resolved against `rootDir`. */
  readonly junitXmlPath?: string;
  /** JUnit XML content, instead of `junitXmlPath`. */
  readonly junitXml?: string;
  /**
   * pytest's rootdir: the directory test paths in the XML are relative to (where `pytest.ini`,
   * `pyproject.toml`, or the command ran). Static discovery scans this directory. Defaults to
   * `process.cwd()`.
   */
  readonly rootDir?: string;
  readonly executionId?: string;
  readonly reportId?: string;
}

/** Result of `importPytestResults()`; pass both parts to `generateReport()`. */
export interface PytestImportResult {
  readonly dataset: ReportDataset;
  /** Captured stdout/stderr, for `generateReport(dataset, { attachmentBodies })`. */
  readonly attachmentBodies: ReadonlyMap<string, Uint8Array>;
  /** Static discovery result, when discovery ran. */
  readonly discovery?: DiscoveryResult;
}

/**
 * pytest names each parameter set `test_x[...]`, while the source declares one `test_x`. When the
 * run executed instances of a discovered function, the function is replaced by those instances,
 * so it counts as executed; a function with no executed instance stays one unexecuted test.
 */
export function expandParametrizedTests(
  discovery: DiscoveryResult,
  executed: readonly TestCase[],
): DiscoveryResult {
  const key = (testCase: TestCase, title: string): string =>
    JSON.stringify([testCase.framework, testCase.relativeFilePath, testCase.suiteHierarchy, title]);
  const executedIds = new Set(executed.map((testCase) => testCase.id));
  const instances = new Map<string, TestCase[]>();
  for (const testCase of executed) {
    const bracket = testCase.title.indexOf('[');
    if (bracket > 0 && testCase.title.endsWith(']')) {
      const base = key(testCase, testCase.title.slice(0, bracket));
      instances.set(base, [...(instances.get(base) ?? []), testCase]);
    }
  }
  const replaced = new Map<string, string[]>();
  const testCases = discovery.testCases.flatMap((testCase) => {
    const found = executedIds.has(testCase.id)
      ? undefined
      : instances.get(key(testCase, testCase.title));
    if (found === undefined) {
      return [testCase];
    }
    replaced.set(
      testCase.id,
      found.map((instance) => instance.id),
    );
    return found.map((instance) => ({
      ...testCase,
      id: instance.id,
      stableId: instance.id,
      title: instance.title,
      fullTitle: instance.fullTitle,
    }));
  });
  if (replaced.size === 0) {
    return discovery;
  }
  return {
    ...discovery,
    testCases,
    suites: discovery.suites.map((suite) => ({
      ...suite,
      testCaseIds: suite.testCaseIds.flatMap((id) => replaced.get(id) ?? [id]),
    })),
  };
}

/**
 * Imports a pytest run from its JUnit XML report (`pytest --junitxml=report.xml`) and, unless
 * `discovery.enabled` is `false`, merges static discovery of the Python test files. pytest is not
 * launched and no project file is imported or executed. Missing, malformed, or incomplete XML
 * produces diagnostics in `dataset.diagnostics` instead of an exception.
 */
export async function importPytestResults(
  options: ImportPytestResultsOptions,
): Promise<PytestImportResult> {
  const {
    junitXmlPath,
    junitXml,
    rootDir: rootOption,
    executionId: idOption,
    reportId,
    ...userConfig
  } = options;
  if (junitXmlPath === undefined && junitXml === undefined) {
    throw new TypeError('importPytestResults() needs junitXmlPath or junitXml.');
  }
  const config = resolveConfig(userConfig);
  const rootDir = path.resolve(rootOption ?? '.');
  const executionId = idOption ?? `exec_pytest_${randomUUID()}`;
  const diagnostics: CollectionDiagnostic[] = [];
  const diagnose = (code: string, message: string): void => {
    diagnostics.push({ code, message, timestamp: new Date().toISOString() });
  };

  let xml = junitXml;
  let fallbackTimestamp = new Date().toISOString();
  if (xml === undefined && junitXmlPath !== undefined) {
    const xmlPath = path.resolve(rootDir, junitXmlPath);
    try {
      xml = await fs.promises.readFile(xmlPath, 'utf8');
      fallbackTimestamp = (await fs.promises.stat(xmlPath)).mtime.toISOString();
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      diagnose(
        missing ? 'JUNIT_FILE_NOT_FOUND' : 'JUNIT_READ_ERROR',
        missing
          ? `JUnit XML report not found: ${junitXmlPath}. Run pytest with --junitxml=${junitXmlPath}.`
          : `JUnit XML report could not be read: ${(error as Error).message}`,
      );
    }
  }

  let discovery: DiscoveryResult | undefined;
  if (config.discovery.enabled) {
    try {
      discovery = await discoverTests({
        ...userConfig,
        discovery: { ...userConfig.discovery, rootDir: '.' },
        baseDir: rootDir,
        discoveryAdapters:
          config.discovery.frameworks === undefined
            ? [pytestDiscoveryAdapter]
            : BUILT_IN_DISCOVERY_ADAPTERS,
      });
    } catch (error) {
      diagnose(
        'DISCOVERY_FAILED',
        `Static test discovery failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  const knownFiles = new Set(
    discovery?.testCases.flatMap((testCase) => testCase.relativeFilePath ?? []),
  );
  const isFile = (relativeFilePath: string): boolean => {
    if (knownFiles.has(relativeFilePath)) {
      return true;
    }
    try {
      const absolute = path.join(rootDir, normalizeRelativePath(relativeFilePath));
      return isInside(rootDir, absolute) && fs.statSync(absolute).isFile();
    } catch {
      return false;
    }
  };
  const data = convertPytestJUnit(xml ?? '<testsuites/>', {
    config,
    executionId,
    fallbackTimestamp,
    isFile,
  });

  const allDiagnostics = [...diagnostics, ...data.diagnostics];
  let dataset: ReportDataset = {
    metadata: createReportMetadata({
      reportId: reportId ?? `rep_pytest_${randomUUID()}`,
      reportTitle: config.title,
      projectName: config.projectName,
      packageVersion: REPORTWRIGHT_VERSION,
      executionIds: [executionId],
      metadata: { source: 'pytest-junit-xml' },
    }),
    executions: [data.execution],
    testCases: data.testCases,
    suites: data.suites,
    results: data.results,
    ...(data.globalErrors.length > 0 ? { globalErrors: data.globalErrors } : {}),
    ...(allDiagnostics.length > 0 ? { diagnostics: allDiagnostics } : {}),
  };
  if (discovery !== undefined) {
    dataset = mergeDiscoveryResult(dataset, expandParametrizedTests(discovery, dataset.testCases));
  }
  return {
    dataset,
    attachmentBodies: data.attachmentBodies,
    ...(discovery !== undefined ? { discovery } : {}),
  };
}
