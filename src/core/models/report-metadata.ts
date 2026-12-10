import type { ExtensibleMetadata, IsoTimestamp } from './common.js';

/**
 * Top-level metadata describing a generated ReportWright report artifact.
 */
export interface ReportMetadata {
  /** Unique identifier for this generated report. */
  readonly reportId: string;
  /** Display title of the report. */
  readonly reportTitle: string;
  /** Project name covered by the report. */
  readonly projectName: string;
  /** Version of the `reportwright` package that produced the report. */
  readonly packageVersion: string;
  /** Timestamp when the report was generated in ISO 8601 format. */
  readonly generatedAt: IsoTimestamp;
  /** Ordered list of `TestExecution.id` values included in this report. */
  readonly executionIds: readonly string[];
  /** Version of the normalized ReportWright data schema (e.g., `"1.0.0"`). */
  readonly schemaVersion: string;
  /** Optional extensible report-level metadata. */
  readonly metadata?: ExtensibleMetadata;
}
