import type {
  AttachmentConfig,
  DiscoveryConfig,
  ReportGenerationConfig,
  ReportWrightConfig,
} from './types.js';

/**
 * Default directories and file patterns excluded from test discovery and reporting.
 * Patterns are matched against paths relative to the discovery root, so a root that is itself
 * inside, say, `build/` is still scanned. ReportWright's own `outputDir` is always skipped.
 */
export const DEFAULT_EXCLUDES: readonly string[] = Object.freeze([
  '**/node_modules/**',
  '**/.git/**',
  '**/dist/**',
  '**/build/**',
  '**/coverage/**',
  '**/.next/**',
  '**/.nuxt/**',
  '**/.output/**',
  '**/vendor/**',
  '**/test-results/**',
  '**/playwright-report/**',
  '**/blob-report/**',
  // Python environments and caches (pytest skips these too).
  '**/.venv/**',
  '**/venv/**',
  '**/site-packages/**',
  '**/__pycache__/**',
  '**/.tox/**',
  '**/.nox/**',
  '**/.pytest_cache/**',
]);

/**
 * Default report generation settings.
 */
export const DEFAULT_REPORT_GENERATION_CONFIG: ReportGenerationConfig = Object.freeze({
  enabled: true,
  cleanOutputDir: true,
  includePassedTests: true,
});

/**
 * Default attachment handling configuration.
 */
export const DEFAULT_ATTACHMENT_CONFIG: AttachmentConfig = Object.freeze({
  enabled: true,
  mode: 'copy',
  outputDir: 'attachments',
  includeScreenshots: true,
  includeVideos: true,
  includeTraces: true,
});

/**
 * Default test discovery configuration.
 */
export const DEFAULT_DISCOVERY_CONFIG: DiscoveryConfig = Object.freeze({
  enabled: true,
  scope: 'workspace',
  testMatch: Object.freeze([
    '**/*.spec.{ts,js,mts,mjs,cts,cjs}',
    '**/*.test.{ts,js,mts,mjs,cts,cjs}',
    '**/test_*.py',
    '**/*_test.py',
  ]),
  exclude: Object.freeze([]),
});

/**
 * Default ReportWright configuration.
 */
export const DEFAULT_CONFIG: ReportWrightConfig = Object.freeze({
  title: 'ReportWright Test Report',
  projectName: 'Default Project',
  outputDir: 'reportwright-report',
  theme: 'light',
  adapter: 'playwright',
  report: DEFAULT_REPORT_GENERATION_CONFIG,
  attachments: DEFAULT_ATTACHMENT_CONFIG,
  discovery: DEFAULT_DISCOVERY_CONFIG,
  exclude: DEFAULT_EXCLUDES,
});
