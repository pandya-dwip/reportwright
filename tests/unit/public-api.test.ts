import { describe, expect, it } from 'vitest';

import * as api from '../../src/index.js';

/**
 * The runtime public API. Adding an export is a minor change; removing or renaming one is a
 * breaking change. Update docs/api.md together with this list.
 */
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
  'ReportWrightPlaywrightReporter',
  'calculateDurationMs',
  'computeFailureGroups',
  'computeReportSummary',
  'createAdapterRegistry',
  'createCanonicalTestIdentity',
  'createPlaywrightReporter',
  'createReportMetadata',
  'createStableTestCaseId',
  'default',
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
  'playwrightAdapter',
  'playwrightDiscoveryAdapter',
  'pytestAdapter',
  'pytestDiscoveryAdapter',
  'registerPlaywrightAdapter',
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

  it('uses the Playwright reporter as the default export', () => {
    expect(api.default).toBe(api.ReportWrightPlaywrightReporter);
  });

  it('exposes the default discovery excludes', () => {
    expect(api.DEFAULT_EXCLUDES).toContain('**/node_modules/**');
    expect(api.DEFAULT_CONFIG.exclude).toEqual(api.DEFAULT_EXCLUDES);
  });
});
