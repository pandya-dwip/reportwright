import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFIG, getPackageIdentity, PACKAGE_NAME } from '../../src/index.js';

describe('ReportWright setup foundation', () => {
  it('exposes the canonical package identity', () => {
    expect(PACKAGE_NAME).toBe('reportwright');
    expect(getPackageIdentity()).toEqual({ name: 'reportwright' });
  });

  it('provides sensible default configuration values', () => {
    expect(DEFAULT_CONFIG.adapter).toBe('playwright');
    expect(DEFAULT_CONFIG.theme).toBe('system');
    expect(DEFAULT_CONFIG.outputDir).toBe('reportwright-report');
    expect(DEFAULT_CONFIG.attachments.enabled).toBe(true);
    expect(DEFAULT_CONFIG.discovery.enabled).toBe(true);
    expect(DEFAULT_CONFIG.exclude.length).toBeGreaterThan(0);
  });
});
