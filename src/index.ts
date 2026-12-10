export { DEFAULT_CONFIG } from './core/config/index.js';
export type {
  AttachmentConfig,
  AttachmentMode,
  DiscoveryConfig,
  FrameworkAdapter,
  ReportTheme,
  ReportWrightConfig,
  ReportWrightUserConfig,
} from './core/config/index.js';
export type {
  Attachment,
  AttachmentType,
  BrowserInfo,
  DiscoveryMetadata,
  EnvironmentInfo,
  ErrorInfo,
  ExecutionMetadata,
  FrameworkId,
  FrameworkInfo,
  OperatingSystemInfo,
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
