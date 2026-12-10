import type { ReportTheme, ReportWrightUserConfig } from '../core/config/types.js';
import type { TestStatus } from '../core/models/common.js';
import type { ReportDataset } from '../core/models/report-dataset.js';

/** Severity of a report validation or generation issue. */
export type ReportIssueSeverity = 'error' | 'warning';

/**
 * A problem found while validating, serializing, or generating a report.
 * `error` issues block generation; `warning` issues are recorded in the report.
 */
export interface ReportIssue {
  readonly severity: ReportIssueSeverity;
  /** Machine-readable code (e.g., `"RESULT_UNKNOWN_TEST_CASE"`). */
  readonly code: string;
  /** Human-readable explanation. */
  readonly message: string;
  /** Location in the dataset (e.g., `"results[3].testCaseId"`), when applicable. */
  readonly path?: string;
}

/** Outcome of `validateReportDataset()`. */
export interface ReportValidationResult {
  /** `true` when no `error` issues were found. */
  readonly valid: boolean;
  readonly errors: readonly ReportIssue[];
  readonly warnings: readonly ReportIssue[];
}

/** Thrown when a dataset or serialized report contains fatal validation errors. */
export class ReportValidationError extends Error {
  readonly issues: readonly ReportIssue[];

  constructor(message: string, issues: readonly ReportIssue[]) {
    const detail = issues
      .slice(0, 5)
      .map((issue) => `  - ${issue.path !== undefined ? `${issue.path}: ` : ''}${issue.message}`)
      .join('\n');
    super(issues.length > 0 ? `${message}\n${detail}` : message);
    this.name = 'ReportValidationError';
    this.issues = issues;
  }
}

/** Thrown when report output cannot be written safely. */
export class ReportGenerationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReportGenerationError';
  }
}

/**
 * Availability of an attachment inside the generated report.
 * - `available`: copied (or written from in-memory content) into the report directory.
 * - `linked`: referenced in place outside the report (`attachments.mode: 'link'`); not portable.
 * - `metadata-only`: no file or in-memory content was available.
 * - `missing`: the referenced file did not exist when the report was generated.
 * - `too-large`: skipped because it exceeds `attachments.maxFileSizeBytes`.
 * - `failed`: the file could not be read or copied.
 */
export type AttachmentAssetStatus =
  'available' | 'linked' | 'metadata-only' | 'missing' | 'too-large' | 'failed';

/** How an attachment is represented in the generated report. */
export interface ReportAssetInfo {
  readonly status: AttachmentAssetStatus;
  /** Report-relative, URL-encoded reference for `available` / `linked` attachments. */
  readonly href?: string;
  /** Explanation for unavailable attachments or safety adjustments. */
  readonly message?: string;
  /** Inline UTF-8 preview for small text-like attachments. */
  readonly previewText?: string;
  /** `true` when `previewText` holds only the start of the content. */
  readonly previewTruncated?: boolean;
}

/** Count of results per normalized status. */
export type StatusCounts = Readonly<Record<TestStatus, number>>;

/** Result counts for one project or browser. */
export interface ResultGroupSummary {
  readonly name: string;
  readonly total: number;
  readonly counts: StatusCounts;
  readonly flaky: number;
}

/**
 * Overall outcome shown in the report header.
 * `empty` means no test produced a result.
 */
export type ReportOverallStatus = 'passed' | 'failed' | 'interrupted' | 'empty';

/** Aggregate metrics computed once at generation time. */
export interface ReportSummary {
  readonly overallStatus: ReportOverallStatus;
  readonly testCases: {
    readonly total: number;
    /** Test cases with at least one result. */
    readonly executed: number;
    /** Test cases known to the run that produced no result. */
    readonly notExecuted: number;
  };
  readonly results: {
    readonly total: number;
    readonly counts: StatusCounts;
    /** Results whose final attempt passed after an earlier attempt did not. */
    readonly flaky: number;
    /** Sum of `retryCount` across results. */
    readonly retries: number;
    /**
     * `(passed + expectedFailure) / (total - skipped)`, or `null` when no non-skipped results exist.
     */
    readonly passRate: number | null;
  };
  /** Sum of execution durations, or `null` when any execution lacks a duration. */
  readonly durationMs: number | null;
  readonly attachments: {
    readonly total: number;
    /** `available` or `linked` attachments. */
    readonly available: number;
  };
  readonly globalErrors: number;
  /** Static discovery coverage, or `null` when the report contains no discovery run. */
  readonly discovery: DiscoveryCoverage | null;
  readonly byProject: readonly ResultGroupSummary[];
  /** Empty when no result carries browser metadata. */
  readonly byBrowser: readonly ResultGroupSummary[];
}

/** How many of the tests found in source were executed in this report. */
export interface DiscoveryCoverage {
  /** Test cases found by static discovery (`discoverySource` `static` or `hybrid`). */
  readonly discovered: number;
  /** Discovered test cases with at least one result. */
  readonly executed: number;
  /** Discovered test cases without any result. Never counted as passed, failed, or skipped. */
  readonly unexecuted: number;
  /** `executed / discovered`, or `null` when nothing was discovered. */
  readonly coverage: number | null;
  /** Executed test cases static discovery did not find (for example, dynamic titles). */
  readonly executedNotDiscovered: number;
}

/**
 * Failures sharing the same error name and first message line.
 * A matching heuristic, not root-cause detection.
 */
export interface FailureGroup {
  readonly key: string;
  /** Error name and first message line used for matching. */
  readonly signature: string;
  readonly resultIds: readonly string[];
}

/** Serialized report format identifier. */
export const REPORT_DOCUMENT_FORMAT = 'reportwright-report' as const;

/**
 * Self-contained report document: embedded in `index.html` and written to `data/report.json`.
 */
export interface ReportDocument {
  readonly format: typeof REPORT_DOCUMENT_FORMAT;
  /** Mirrors `dataset.metadata.schemaVersion`. */
  readonly schemaVersion: string;
  readonly generator: {
    readonly name: 'reportwright';
    readonly version: string;
    readonly generatedAt: string;
  };
  readonly settings: {
    readonly title: string;
    readonly theme: ReportTheme;
    readonly includePassedTests: boolean;
  };
  /** Prepared dataset: JSON-safe copy with attachment references rewritten to report paths. */
  readonly dataset: ReportDataset;
  /** Attachment availability keyed by `Attachment.id`. */
  readonly assets: Readonly<Record<string, ReportAssetInfo>>;
  readonly summary: ReportSummary;
  readonly failureGroups: readonly FailureGroup[];
  /** Non-fatal validation, serialization, and asset issues. */
  readonly warnings: readonly ReportIssue[];
}

/** Options for `generateReport()`; uses the standard ReportWright configuration. */
export interface GenerateReportOptions extends ReportWrightUserConfig {
  /** Directory used to resolve a relative `outputDir` and relative attachment paths. Defaults to `process.cwd()`. */
  readonly baseDir?: string;
  /**
   * In-memory attachment content keyed by `Attachment.id`, for attachments that have no file.
   * Written into the report instead of being shown as metadata-only.
   */
  readonly attachmentBodies?: ReadonlyMap<string, Uint8Array>;
}

/** Outcome of `generateReport()`. */
export interface GenerateReportResult {
  /** Absolute report directory. */
  readonly outputDir: string;
  /** Absolute path to the generated `index.html`. */
  readonly indexHtmlPath: string;
  /** Absolute path to the generated `data/report.json`. */
  readonly dataJsonPath: string;
  /** Non-fatal issues, also shown in the report's settings page. */
  readonly warnings: readonly ReportIssue[];
  readonly summary: ReportSummary;
}
