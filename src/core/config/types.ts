import type { FrameworkId, TestLanguage } from '../models/common.js';

/**
 * Supported color themes for the ReportWright dashboard.
 */
export type ReportTheme = 'light' | 'dark' | 'system';

/**
 * Supported test framework adapters.
 * Extensible via custom adapter identifiers while preserving autocomplete for built-in adapters.
 */
export type FrameworkAdapter = FrameworkId;

/**
 * Strategy for handling test attachments in generated static reports.
 */
export type AttachmentMode = 'copy' | 'inline' | 'link';

/**
 * Scope governing how static test discovery searches for test files.
 */
export type DiscoveryScope = 'workspace' | 'paths';

/**
 * Optional report generation settings.
 */
export interface ReportGenerationConfig {
  /** Whether report artifacts (HTML report and `data/report.json`) are generated. */
  readonly enabled: boolean;
  /** Whether to clean `outputDir` before generating new report artifacts. */
  readonly cleanOutputDir: boolean;
  /** Whether passed test cases are included in generated report views. */
  readonly includePassedTests: boolean;
}

/**
 * Configuration options for test execution attachments.
 */
export interface AttachmentConfig {
  /** Whether attachments are processed and included in the report. */
  readonly enabled: boolean;
  /** Strategy used to store or reference attachment files. */
  readonly mode: AttachmentMode;
  /** Output subdirectory (relative to report `outputDir`) for copied attachments. */
  readonly outputDir: string;
  /** Include screenshot attachments in the report. */
  readonly includeScreenshots: boolean;
  /** Include video attachments in the report. */
  readonly includeVideos: boolean;
  /** Include trace attachments in the report. */
  readonly includeTraces: boolean;
  /** Optional maximum single attachment file size in bytes. */
  readonly maxFileSizeBytes?: number;
}

/**
 * Configuration options for static test case discovery.
 */
export interface DiscoveryConfig {
  /** Whether test discovery is enabled. */
  readonly enabled: boolean;
  /** Scope used to determine which files participate in discovery. */
  readonly scope: DiscoveryScope;
  /** Glob patterns matching included test files during discovery. */
  readonly testMatch: readonly string[];
  /** Glob patterns specifically excluded from test discovery. */
  readonly exclude: readonly string[];
  /** Optional root directory for test discovery. */
  readonly rootDir?: string;
  /** Optional filter restricting discovery to specific programming languages. */
  readonly languages?: readonly TestLanguage[];
  /** Optional filter restricting discovery to specific test frameworks. */
  readonly frameworks?: readonly FrameworkId[];
}

/**
 * Fully resolved ReportWright configuration.
 */
export interface ReportWrightConfig {
  /** Display title shown in the generated report. */
  readonly title: string;
  /** Name of the project under test. */
  readonly projectName: string;
  /** Output directory path for generated report artifacts. */
  readonly outputDir: string;
  /** Color theme for the reporting dashboard. */
  readonly theme: ReportTheme;
  /** Primary selected framework adapter identifier. */
  readonly adapter: FrameworkAdapter;
  /** Optional ordered list of enabled/preferred framework adapters. */
  readonly adapters?: readonly FrameworkAdapter[];
  /** Optional report generation settings. */
  readonly report: ReportGenerationConfig;
  /** Attachment handling configuration. */
  readonly attachments: AttachmentConfig;
  /** Test discovery configuration. */
  readonly discovery: DiscoveryConfig;
  /** Glob patterns for directories and files excluded from discovery and reporting. */
  readonly exclude: readonly string[];
  /** Extensible adapter-specific configuration options. */
  readonly adapterOptions?: Readonly<Record<string, unknown>>;
}

/**
 * User-supplied partial configuration accepted by ReportWright configuration entry points.
 */
export interface ReportWrightUserConfig {
  readonly title?: string;
  readonly projectName?: string;
  readonly outputDir?: string;
  readonly theme?: ReportTheme;
  readonly adapter?: FrameworkAdapter;
  readonly adapters?: readonly FrameworkAdapter[];
  readonly report?: Partial<ReportGenerationConfig>;
  readonly attachments?: Partial<AttachmentConfig>;
  readonly discovery?: Partial<DiscoveryConfig>;
  readonly exclude?: readonly string[];
  readonly adapterOptions?: Readonly<Record<string, unknown>>;
}
