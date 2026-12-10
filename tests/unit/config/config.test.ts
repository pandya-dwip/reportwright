import { describe, expect, it } from 'vitest';

import {
  ConfigValidationError,
  DEFAULT_CONFIG,
  resolveConfig,
  validateConfig,
  type ReportWrightUserConfig,
} from '../../../src/index.js';

describe('Configuration resolution and validation', () => {
  it('returns DEFAULT_CONFIG when no user configuration is supplied', () => {
    const resolved = resolveConfig();

    expect(resolved).toEqual(DEFAULT_CONFIG);
    expect(resolved.title).toBe('ReportWright Test Report');
    expect(resolved.theme).toBe('light');
    expect(resolved.attachments.outputDir).toBe('attachments');
    expect(resolved.discovery.scope).toBe('workspace');
    expect(resolved.report.cleanOutputDir).toBe(true);
  });

  it('merges nested objects predictably without mutating caller objects', () => {
    const userConfig: ReportWrightUserConfig = {
      title: '  Billing Suite  ',
      projectName: 'payments',
      theme: 'dark',
      attachments: {
        includeVideos: false,
        maxFileSizeBytes: 5_000_000,
      },
      discovery: {
        scope: 'paths',
        rootDir: '  ./e2e  ',
        languages: ['typescript'],
        frameworks: ['playwright'],
      },
      report: {
        cleanOutputDir: false,
      },
      adapterOptions: {
        useTraceViewer: true,
      },
    };

    const resolved = resolveConfig(userConfig);

    expect(resolved.title).toBe('Billing Suite');
    expect(resolved.projectName).toBe('payments');
    expect(resolved.outputDir).toBe(DEFAULT_CONFIG.outputDir);
    expect(resolved.theme).toBe('dark');
    expect(resolved.attachments).toEqual({
      enabled: true,
      mode: 'copy',
      outputDir: 'attachments',
      includeScreenshots: true,
      includeVideos: false,
      includeTraces: true,
      maxFileSizeBytes: 5_000_000,
    });
    expect(resolved.discovery).toEqual({
      enabled: true,
      scope: 'paths',
      testMatch: DEFAULT_CONFIG.discovery.testMatch,
      exclude: [],
      rootDir: './e2e',
      languages: ['typescript'],
      frameworks: ['playwright'],
    });
    expect(resolved.report).toEqual({
      enabled: true,
      cleanOutputDir: false,
      includePassedTests: true,
    });
    expect(resolved.adapterOptions).toEqual({ useTraceViewer: true });
    expect(userConfig.title).toBe('  Billing Suite  ');
  });

  it('replaces default arrays when user arrays are explicitly provided', () => {
    const customExcludes = ['**/legacy/**'];
    const customTestMatch = ['e2e/**/*.e2e.ts'];

    const resolved = resolveConfig({
      exclude: customExcludes,
      discovery: {
        testMatch: customTestMatch,
        exclude: ['e2e/flaky/**'],
      },
      adapters: ['playwright', 'pytest'],
    });

    expect(resolved.exclude).toEqual(['**/legacy/**']);
    expect(resolved.discovery.testMatch).toEqual(['e2e/**/*.e2e.ts']);
    expect(resolved.discovery.exclude).toEqual(['e2e/flaky/**']);
    expect(resolved.adapters).toEqual(['playwright', 'pytest']);

    // Verify caller array mutation does not mutate resolved config
    customExcludes.push('**/mutated/**');
    expect(resolved.exclude).toEqual(['**/legacy/**']);
  });

  it('allows omitting optional fields cleanly', () => {
    const resolved = resolveConfig({
      projectName: 'minimal-service',
    });

    expect(resolved.attachments.maxFileSizeBytes).toBeUndefined();
    expect(resolved.discovery.rootDir).toBeUndefined();
    expect(resolved.discovery.languages).toBeUndefined();
    expect(resolved.discovery.frameworks).toBeUndefined();
    expect(resolved.adapters).toBeUndefined();
    expect(resolved.adapterOptions).toBeUndefined();
  });

  it('rejects invalid configuration values with descriptive field paths', () => {
    const invalidThemeConfig = { theme: 'neon' } as unknown as ReportWrightUserConfig;

    expect(() => resolveConfig(invalidThemeConfig)).toThrowError(ConfigValidationError);

    try {
      validateConfig(invalidThemeConfig);
      expect.fail('Expected validateConfig to throw for invalid theme');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError);
      const validationError = error as ConfigValidationError;
      expect(validationError.field).toBe('theme');
      expect(validationError.message).toContain('theme');
    }
  });

  it('reports nested invalid fields and invalid arrays explicitly', () => {
    const badConfig = {
      title: '   ',
      attachments: {
        mode: 'ftp',
        maxFileSizeBytes: -10,
      },
      discovery: {
        enabled: true,
        testMatch: [],
        scope: 'global',
      },
      exclude: ['valid-glob', ''],
    } as unknown as ReportWrightUserConfig;

    try {
      resolveConfig(badConfig);
      expect.fail('Expected resolveConfig to throw on invalid fields');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError);
      const validationError = error as ConfigValidationError;
      const fields = validationError.issues.map((issue) => issue.field);

      expect(fields).toContain('title');
      expect(fields).toContain('attachments.mode');
      expect(fields).toContain('attachments.maxFileSizeBytes');
      expect(fields).toContain('discovery.testMatch');
      expect(fields).toContain('discovery.scope');
      expect(fields).toContain('exclude[1]');
    }
  });

  it('allows empty discovery.testMatch when discovery is disabled', () => {
    const resolved = resolveConfig({
      discovery: {
        enabled: false,
        testMatch: [],
      },
    });

    expect(resolved.discovery.enabled).toBe(false);
    expect(resolved.discovery.testMatch).toEqual([]);
  });

  it('rejects non-object root configuration values', () => {
    expect(() => resolveConfig(null as unknown as ReportWrightUserConfig)).toThrowError(
      ConfigValidationError,
    );
    expect(() => resolveConfig([] as unknown as ReportWrightUserConfig)).toThrowError(
      ConfigValidationError,
    );
  });
});
