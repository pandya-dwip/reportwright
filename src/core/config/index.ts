export {
  DEFAULT_ATTACHMENT_CONFIG,
  DEFAULT_CONFIG,
  DEFAULT_DISCOVERY_CONFIG,
  DEFAULT_EXCLUDES,
  DEFAULT_REPORT_GENERATION_CONFIG,
} from './defaults.js';
export { ConfigValidationError, type ConfigValidationIssue } from './errors.js';
export { resolveConfig, validateConfig } from './resolve.js';
export type {
  AttachmentConfig,
  AttachmentMode,
  DiscoveryConfig,
  DiscoveryScope,
  FrameworkAdapter,
  ReportGenerationConfig,
  ReportTheme,
  ReportWrightConfig,
  ReportWrightUserConfig,
} from './types.js';
