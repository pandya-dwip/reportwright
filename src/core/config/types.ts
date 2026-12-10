/**
 * Supported color themes for the ReportWright dashboard.
 */
export type ReportTheme = 'light' | 'dark' | 'system';

/**
 * Supported test framework adapters.
 * Extensible via custom adapter identifiers while preserving autocomplete for built-in adapters.
 */
export type FrameworkAdapter = 'playwright' | (string & {});

/**
 * Strategy for handling test attachments in generated static reports.
 */
export type AttachmentMode = 'copy' | 'inline' | 'link';

/**
 * Configuration options for test execution attachments.
 */
export interface AttachmentConfig {
  /** Whether attachments are processed and included in the report. */
  readonly enabled: boolean;
  /** Strategy used to store or reference attachment files. */
  readonly mode: AttachmentMode;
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
  /** Glob patterns matching test files during discovery. */
  readonly testMatch: readonly string[];
  /** Optional root directory for test discovery. */
  readonly rootDir?: string;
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
  /** Selected framework adapter identifier. */
  readonly adapter: FrameworkAdapter;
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
 * User-supplied partial configuration accepted by future ReportWright entry points.
 */
export interface ReportWrightUserConfig {
  readonly title?: string;
  readonly projectName?: string;
  readonly outputDir?: string;
  readonly theme?: ReportTheme;
  readonly adapter?: FrameworkAdapter;
  readonly attachments?: Partial<AttachmentConfig>;
  readonly discovery?: Partial<DiscoveryConfig>;
  readonly exclude?: readonly string[];
  readonly adapterOptions?: Readonly<Record<string, unknown>>;
}
