import type { ExtensibleMetadata, IsoTimestamp } from '../models/common.js';
import type { ReportMetadata } from '../models/report-metadata.js';

/**
 * Authoritative semantic version of the serialized ReportWright report data schema.
 *
 * Versioning convention (`MAJOR.MINOR.PATCH`):
 * - `MAJOR`: Breaking structural or semantic changes to normalized report entities.
 * - `MINOR`: Backwards-compatible additive fields or optional model capabilities.
 * - `PATCH`: Non-structural fixes or documentation clarifications with identical data shapes.
 */
export const CURRENT_REPORT_SCHEMA_VERSION = '1.0.0' as const;

/**
 * Type alias representing a semantic report schema version string.
 */
export type ReportSchemaVersion = typeof CURRENT_REPORT_SCHEMA_VERSION | (string & {});

/**
 * Input options for creating a `ReportMetadata` record stamped with the current schema version.
 */
export interface CreateReportMetadataInput {
  /** Unique identifier for this generated report. */
  readonly reportId: string;
  /** Display title of the report. */
  readonly reportTitle: string;
  /** Project name covered by the report. */
  readonly projectName: string;
  /** Version of the `reportwright` package generating the report. */
  readonly packageVersion: string;
  /** Ordered list of `TestExecution.id` values included in the report. */
  readonly executionIds: readonly string[];
  /** Optional ISO 8601 generation timestamp. Defaults to `new Date().toISOString()`. */
  readonly generatedAt?: IsoTimestamp;
  /** Optional extensible report-level metadata. */
  readonly metadata?: ExtensibleMetadata;
}

/**
 * Creates a `ReportMetadata` object stamped with `CURRENT_REPORT_SCHEMA_VERSION`.
 */
export function createReportMetadata(input: CreateReportMetadataInput): ReportMetadata {
  return {
    reportId: input.reportId,
    reportTitle: input.reportTitle,
    projectName: input.projectName,
    packageVersion: input.packageVersion,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    executionIds: [...input.executionIds],
    schemaVersion: CURRENT_REPORT_SCHEMA_VERSION,
    ...(input.metadata !== undefined ? { metadata: { ...input.metadata } } : {}),
  };
}
