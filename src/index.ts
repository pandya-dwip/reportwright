export {
  createPlaywrightReporter,
  playwrightAdapter,
  registerPlaywrightAdapter,
  ReportWrightPlaywrightReporter,
  ReportWrightPlaywrightReporter as default,
  type PlaywrightExecutionSnapshot,
} from './adapters/playwright/index.js';
export type {
  PlaywrightCollectionDiagnostic,
  PlaywrightExecutionDataset,
  PlaywrightGlobalError,
  PlaywrightReporterOptions,
} from './adapters/playwright/index.js';
export {
  importPytestResults,
  pytestAdapter,
  registerPytestAdapter,
  type ImportPytestResultsOptions,
  type PytestImportResult,
  type PytestJUnitSnapshot,
} from './adapters/pytest/index.js';
export * from './generator/index.js';
export * from './discovery/index.js';
export {
  AdapterNotFoundError,
  AdapterRegistry,
  createAdapterRegistry,
  DuplicateAdapterError,
  InvalidAdapterError,
} from './adapters/registry/index.js';
export type {
  AdapterCapabilities,
  DiscoveryAdapterInput,
  DiscoveryAdapterResult,
  ExecutionAdapterInput,
  ExecutionAdapterResult,
  TestDiscoveryCapability,
  TestExecutionCapability,
  TestFrameworkAdapter,
} from './core/adapters/index.js';
export {
  ConfigValidationError,
  DEFAULT_CONFIG,
  DEFAULT_EXCLUDES,
  resolveConfig,
  validateConfig,
} from './core/config/index.js';
export type {
  AttachmentConfig,
  AttachmentMode,
  ConfigValidationIssue,
  DiscoveryConfig,
  DiscoveryScope,
  FrameworkAdapter,
  ReportGenerationConfig,
  ReportTheme,
  ReportWrightConfig,
  ReportWrightUserConfig,
} from './core/config/index.js';
export {
  createCanonicalTestIdentity,
  createStableTestCaseId,
  normalizeRelativePath,
  type StableTestIdentityInput,
} from './core/identity/index.js';
export type {
  Attachment,
  AttachmentType,
  BrowserInfo,
  CollectionDiagnostic,
  DiscoveryAdapterInfo,
  DiscoveryDiagnostic,
  DiscoveryDiagnosticSeverity,
  DiscoveryMetadata,
  DiscoveryRun,
  DiscoveryScanSummary,
  EnvironmentInfo,
  ErrorInfo,
  ExecutionMetadata,
  FrameworkId,
  FrameworkInfo,
  GlobalExecutionError,
  OperatingSystemInfo,
  ReportDataset,
  ReportMetadata,
  RuntimeInfo,
  SourceLocation,
  TestAttempt,
  TestCase,
  TestExecution,
  TestLanguage,
  TestResult,
  TestStatus,
  TestStep,
  TestSuite,
} from './core/models/index.js';
export {
  calculateDurationMs,
  normalizeDurationMs,
  normalizeStatus,
  normalizeTimestamp,
  type DurationUnit,
  type NormalizedStatusResult,
  type TimestampInput,
} from './core/normalization/index.js';
export {
  createReportMetadata,
  CURRENT_REPORT_SCHEMA_VERSION,
  isCompatibleSchemaVersion,
  type CreateReportMetadataInput,
  type ReportSchemaVersion,
} from './core/schema/index.js';

/**
 * Canonical package identifier for ReportWright.
 */
export const PACKAGE_NAME = 'reportwright' as const;

/**
 * Package identity metadata without hardcoded release version coupling.
 */
export interface PackageIdentity {
  readonly name: typeof PACKAGE_NAME;
}

/**
 * Returns the version-independent package identity for ReportWright.
 */
export function getPackageIdentity(): PackageIdentity {
  return { name: PACKAGE_NAME };
}
