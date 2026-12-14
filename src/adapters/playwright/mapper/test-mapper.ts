import { createHash } from 'node:crypto';
import type { Suite as PwSuite, TestCase as PwTestCase } from '@playwright/test/reporter';

import { createStableTestCaseId } from '../../../core/identity/stable-id.js';
import type { TestLanguage } from '../../../core/models/common.js';
import type { TestCase } from '../../../core/models/test-case.js';
import type { TestSuite } from '../../../core/models/test-suite.js';
import { suiteType, testTags } from '../compat.js';
import type { PlaywrightCollectionDiagnostic } from '../types.js';
import { mapPlaywrightLocation, tryResolveRelativePath } from './path-utils.js';

export function inferPlaywrightLanguage(filePath: string | undefined): TestLanguage {
  if (filePath === undefined) {
    return 'typescript';
  }
  const lower = filePath.toLowerCase();
  if (
    lower.endsWith('.js') ||
    lower.endsWith('.mjs') ||
    lower.endsWith('.cjs') ||
    lower.endsWith('.jsx')
  ) {
    return 'javascript';
  }
  return 'typescript';
}

/**
 * Extracts user-declared `describe` suite titles from outermost to innermost for a Playwright test.
 */
export function extractDescribeHierarchy(pwTest: PwTestCase): readonly string[] {
  const hierarchy: string[] = [];
  let current: PwSuite | undefined = pwTest.parent;
  while (current !== undefined) {
    if (suiteType(current) === 'describe' && current.title.length > 0) {
      hierarchy.unshift(current.title);
    }
    current = current.parent;
  }
  return hierarchy;
}

/**
 * Computes a deterministic `TestSuite` ID within a report from Playwright suite attributes.
 */
export function createDeterministicSuiteId(pwSuite: PwSuite, rootDir?: string): string {
  const projectName = pwSuite.project()?.name ?? '';
  const relativeFile = tryResolveRelativePath(pwSuite.location?.file, rootDir);
  const titlePath = pwSuite.titlePath();
  const payload = JSON.stringify([
    'playwright',
    suiteType(pwSuite),
    projectName,
    relativeFile ?? pwSuite.location?.file ?? '',
    titlePath,
  ]);
  const digest = createHash('sha256').update(payload, 'utf8').digest('hex');
  return `suite_${digest.slice(0, 20)}`;
}

function resolveSuiteTitle(pwSuite: PwSuite, relativeFilePath: string | undefined): string {
  const type = suiteType(pwSuite);
  if (type === 'root') {
    return 'Root';
  }
  if (type === 'project') {
    return pwSuite.title.trim().length > 0 ? pwSuite.title : 'Default Project';
  }
  if (type === 'file') {
    return relativeFilePath ?? (pwSuite.title.length > 0 ? pwSuite.title : 'Unknown File');
  }
  return pwSuite.title.length > 0 ? pwSuite.title : 'Anonymous Suite';
}

export interface MapPlaywrightTestCaseInput {
  readonly pwTest: PwTestCase;
  readonly rootDir?: string;
  readonly parentSuiteId?: string;
  readonly disambiguateWithLocation?: boolean;
  readonly discoveredAt: string;
}

export interface MapPlaywrightTestCaseOutput {
  readonly testCase: TestCase;
  readonly diagnostics: readonly PlaywrightCollectionDiagnostic[];
}

/**
 * Maps a Playwright `TestCase` into a framework-independent ReportWright `TestCase`.
 * Uses M2's `createStableTestCaseId` so the same logical test shares one ID across projects and runs.
 */
export function mapPlaywrightTestCase(
  input: MapPlaywrightTestCaseInput,
): MapPlaywrightTestCaseOutput {
  const { pwTest, rootDir, parentSuiteId, disambiguateWithLocation, discoveredAt } = input;
  const diagnostics: PlaywrightCollectionDiagnostic[] = [];

  const filePath = pwTest.location.file.trim().length > 0 ? pwTest.location.file : undefined;
  const relativeFilePath = tryResolveRelativePath(filePath, rootDir);
  const suiteHierarchy = extractDescribeHierarchy(pwTest);
  const fullTitle =
    suiteHierarchy.length > 0 ? `${suiteHierarchy.join(' > ')} > ${pwTest.title}` : pwTest.title;
  const language = inferPlaywrightLanguage(filePath);
  const sourceLocation = mapPlaywrightLocation(pwTest.location, rootDir);

  let id: string;
  let stableId: string | undefined;

  if (relativeFilePath !== undefined) {
    stableId = createStableTestCaseId({
      framework: 'playwright',
      relativeFilePath,
      suiteHierarchy,
      fullTitle,
      ...(disambiguateWithLocation === true
        ? {
            sourceLocation: {
              line: pwTest.location.line,
              column: pwTest.location.column,
            },
          }
        : {}),
    });
    id = stableId;
  } else {
    const fallbackFile = filePath !== undefined ? filePath.replaceAll('\\', '/') : 'unknown-file';
    if (filePath !== undefined) {
      diagnostics.push({
        code: 'TEST_OUTSIDE_ROOT_DIR',
        message: `Test "${fullTitle}" path "${filePath}" could not be resolved relative to rootDir "${rootDir ?? ''}"; using fallback ID.`,
        timestamp: discoveredAt,
        context: { filePath, rootDir, title: pwTest.title },
      });
    }
    const payload = JSON.stringify([
      'playwright',
      fallbackFile,
      suiteHierarchy,
      fullTitle,
      ...(disambiguateWithLocation === true
        ? [{ line: pwTest.location.line, column: pwTest.location.column }]
        : []),
    ]);
    const digest = createHash('sha256').update(payload, 'utf8').digest('hex');
    id = `tc_${digest.slice(0, 24)}`;
  }

  const tags = [...new Set(testTags(pwTest))];

  const testCase: TestCase = {
    id,
    ...(stableId !== undefined ? { stableId } : {}),
    title: pwTest.title,
    fullTitle,
    ...(filePath !== undefined ? { filePath } : {}),
    ...(relativeFilePath !== undefined ? { relativeFilePath } : {}),
    language,
    framework: 'playwright',
    suiteHierarchy,
    ...(parentSuiteId !== undefined ? { suiteId: parentSuiteId } : {}),
    tags,
    ...(sourceLocation !== undefined ? { sourceLocation } : {}),
    discovery: {
      discoveredAt,
      sourceAvailable: filePath !== undefined,
      discoverySource: 'execution',
      adapterId: 'playwright',
      externalId: pwTest.id,
    },
    ...(pwTest.annotations.length > 0
      ? {
          metadata: {
            annotations: pwTest.annotations.map((annotation) => ({
              type: annotation.type,
              ...(annotation.description !== undefined
                ? { description: annotation.description }
                : {}),
            })),
          },
        }
      : {}),
  };

  return { testCase, diagnostics };
}

/**
 * Creates a `TestSuite` skeleton from a Playwright `Suite`.
 */
export function mapPlaywrightSuiteSkeleton(
  pwSuite: PwSuite,
  suiteId: string,
  parentSuiteId: string | undefined,
  childSuiteIds: readonly string[],
  testCaseIds: readonly string[],
  rootDir?: string,
): TestSuite {
  const type = suiteType(pwSuite);
  const isFileOrDescribe = type === 'file' || type === 'describe';
  const rawFile = isFileOrDescribe ? pwSuite.location?.file : undefined;
  const filePath = rawFile !== undefined && rawFile.trim().length > 0 ? rawFile : undefined;
  const relativeFilePath = tryResolveRelativePath(filePath, rootDir);
  const title = resolveSuiteTitle(pwSuite, relativeFilePath);
  const location = isFileOrDescribe ? mapPlaywrightLocation(pwSuite.location, rootDir) : undefined;
  const language = inferPlaywrightLanguage(filePath);
  const titlePath = pwSuite.titlePath().filter((segment) => segment.length > 0);

  return {
    id: suiteId,
    title,
    ...(titlePath.length > 0 ? { fullTitle: titlePath.join(' > ') } : {}),
    ...(parentSuiteId !== undefined ? { parentSuiteId } : {}),
    childSuiteIds: [...childSuiteIds],
    testCaseIds: [...testCaseIds],
    ...(filePath !== undefined ? { filePath } : {}),
    ...(relativeFilePath !== undefined ? { relativeFilePath } : {}),
    framework: 'playwright',
    language,
    ...(location !== undefined ? { sourceLocation: location } : {}),
    metadata: {
      playwrightSuiteType: type,
      ...(pwSuite.project()?.name !== undefined ? { projectName: pwSuite.project()?.name } : {}),
    },
  };
}
