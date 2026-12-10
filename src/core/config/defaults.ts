import type { AttachmentConfig, DiscoveryConfig, ReportWrightConfig } from './types.js';

/**
 * Default directories and file patterns excluded from test discovery and reporting.
 */
export const DEFAULT_EXCLUDES: readonly string[] = Object.freeze([
  '**/node_modules/**',
  '**/.git/**',
  '**/dist/**',
  '**/test-results/**',
  '**/playwright-report/**',
]);

/**
 * Default attachment handling configuration.
 */
export const DEFAULT_ATTACHMENT_CONFIG: AttachmentConfig = Object.freeze({
  enabled: true,
  mode: 'copy',
  includeScreenshots: true,
  includeVideos: true,
  includeTraces: true,
});

/**
 * Default test discovery configuration.
 */
export const DEFAULT_DISCOVERY_CONFIG: DiscoveryConfig = Object.freeze({
  enabled: true,
  testMatch: Object.freeze([
    '**/*.spec.{ts,js,mts,mjs,cts,cjs}',
    '**/*.test.{ts,js,mts,mjs,cts,cjs}',
  ]),
});

/**
 * Default ReportWright configuration.
 */
export const DEFAULT_CONFIG: ReportWrightConfig = Object.freeze({
  title: 'ReportWright Test Report',
  projectName: 'Default Project',
  outputDir: 'reportwright-report',
  theme: 'system',
  adapter: 'playwright',
  attachments: DEFAULT_ATTACHMENT_CONFIG,
  discovery: DEFAULT_DISCOVERY_CONFIG,
  exclude: DEFAULT_EXCLUDES,
});
