export { generateReport } from './generate.js';
export {
  escapeJsonForHtml,
  parseReportDocument,
  serializeReportDocument,
  toJsonCompatible,
  type JsonConversion,
  type JsonValue,
} from './serialize.js';
export {
  computeFailureGroups,
  computeReportSummary,
  isDiscoveredTestCase,
  isFlakyResult,
} from './summary.js';
export {
  REPORT_DOCUMENT_FORMAT,
  ReportGenerationError,
  ReportValidationError,
  type AttachmentAssetStatus,
  type DiscoveryCoverage,
  type FailureGroup,
  type GenerateReportOptions,
  type GenerateReportResult,
  type ReportAssetInfo,
  type ReportDocument,
  type ReportIssue,
  type ReportIssueSeverity,
  type ReportOverallStatus,
  type ReportSummary,
  type ReportValidationResult,
  type ResultGroupSummary,
  type StatusCounts,
} from './types.js';
export { validateReportDataset } from './validate.js';
