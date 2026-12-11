import { describe, expect, it } from 'vitest';

import * as api from '../../src/index.js';
import * as playwright from '../../src/playwright.js';

/**
 * The runtime public API of the package root (`reportwright`). Adding an export is a minor change; removing or renaming one is a
 * breaking change. Update docs/api.md together with this list.
 */
/** The runtime API of `reportwright/playwright`. */
const PLAYWRIGHT_RUNTIME_EXPORTS = [
  'ReportWrightPlaywrightReporter',
  'createPlaywrightReporter',
  'default',
  'playwrightAdapter',
  'registerPlaywrightAdapter',
];

const PUBLIC_RUNTIME_EXPORTS = [
  'AdapterNotFoundError',
  'AdapterRegistry',
  'CURRENT_REPORT_SCHEMA_VERSION',
  'ConfigValidationError',
  'DEFAULT_CONFIG',
  'DEFAULT_EXCLUDES',
  'DuplicateAdapterError',
  'InvalidAdapterError',
  'PACKAGE_NAME',
  'REPORT_DOCUMENT_FORMAT',
  'ReportGenerationError',
  'ReportValidationError',
  'calculateDurationMs',
  'computeFailureGroups',
  'computeReportSummary',
  'createAdapterRegistry',
  'createCanonicalTestIdentity',
  'createReportMetadata',
  'createStableTestCaseId',
  'discoverTests',
  'escapeJsonForHtml',
  'generateReport',
  'getPackageIdentity',
  'importPytestResults',
  'isCompatibleSchemaVersion',
  'isDiscoveredTestCase',
  'isFlakyResult',
  'mergeDiscoveryResult',
  'normalizeDurationMs',
  'normalizeRelativePath',
  'normalizeStatus',
  'normalizeTimestamp',
  'parseReportDocument',
  'playwrightDiscoveryAdapter',
  'pytestAdapter',
  'pytestDiscoveryAdapter',
  'registerPytestAdapter',
  'resolveConfig',
  'serializeReportDocument',
  'toJsonCompatible',
  'validateConfig',
  'validateReportDataset',
];

describe('public API', () => {
  it('exports exactly the documented runtime names', () => {
    expect(Object.keys(api).sort()).toEqual([...PUBLIC_RUNTIME_EXPORTS].sort());
  });

  it('keeps the root free of Playwright exports and of a default export', () => {
    expect(
      Object.keys(api).filter((name) => /playwright(?!Discovery)|^default$/i.test(name)),
    ).toEqual([]);
  });

  it('exposes the default discovery excludes', () => {
    expect(api.DEFAULT_EXCLUDES).toContain('**/node_modules/**');
    expect(api.DEFAULT_CONFIG.exclude).toEqual(api.DEFAULT_EXCLUDES);
  });
});

describe('reportwright/playwright API', () => {
  it('exports exactly the documented runtime names', () => {
    expect(Object.keys(playwright).sort()).toEqual([...PLAYWRIGHT_RUNTIME_EXPORTS].sort());
  });

  it('uses the Playwright reporter as the default export (what Playwright loads)', () => {
    expect(playwright.default).toBe(playwright.ReportWrightPlaywrightReporter);
  });
});
