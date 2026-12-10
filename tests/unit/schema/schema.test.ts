import { describe, expect, it } from 'vitest';

import {
  CURRENT_REPORT_SCHEMA_VERSION,
  createReportMetadata,
  type ReportMetadata,
} from '../../../src/index.js';

describe('Report schema versioning', () => {
  it('exposes the authoritative SemVer schema version constant', () => {
    expect(CURRENT_REPORT_SCHEMA_VERSION).toBe('1.1.0');
    expect(CURRENT_REPORT_SCHEMA_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('integrates CURRENT_REPORT_SCHEMA_VERSION into ReportMetadata via createReportMetadata', () => {
    const metadata: ReportMetadata = createReportMetadata({
      reportId: 'rep-20261210-01',
      reportTitle: 'Checkout Suite',
      projectName: 'storefront',
      packageVersion: '0.1.0',
      generatedAt: '2026-12-10T10:00:00.000Z',
      executionIds: ['exec-1', 'exec-2'],
      metadata: { ci: true },
    });

    expect(metadata.schemaVersion).toBe(CURRENT_REPORT_SCHEMA_VERSION);
    expect(metadata.executionIds).toEqual(['exec-1', 'exec-2']);
    expect(metadata.generatedAt).toBe('2026-12-10T10:00:00.000Z');
    expect(metadata.metadata).toEqual({ ci: true });
  });

  it('generates a valid ISO 8601 timestamp when generatedAt is omitted', () => {
    const metadata = createReportMetadata({
      reportId: 'rep-auto-ts',
      reportTitle: 'Smoke Suite',
      projectName: 'api',
      packageVersion: '0.1.0',
      executionIds: ['exec-1'],
    });

    expect(metadata.schemaVersion).toBe(CURRENT_REPORT_SCHEMA_VERSION);
    expect(Number.isNaN(Date.parse(metadata.generatedAt))).toBe(false);
    expect(metadata.generatedAt.endsWith('Z')).toBe(true);
  });
});
