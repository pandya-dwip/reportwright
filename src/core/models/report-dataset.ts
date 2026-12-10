import type { ErrorInfo, IsoTimestamp } from './common.js';
import type { DiscoveryRun } from './discovery.js';
import type { ReportMetadata } from './report-metadata.js';
import type { TestCase } from './test-case.js';
import type { TestExecution } from './test-execution.js';
import type { TestResult } from './test-result.js';
import type { TestSuite } from './test-suite.js';

/**
 * Non-fatal diagnostic recorded while collecting or processing report data.
 */
export interface CollectionDiagnostic {
  /** Machine-readable diagnostic code (e.g., `"ATTACHMENT_FILE_MISSING"`). */
  readonly code: string;
  /** Human-readable diagnostic message. */
  readonly message: string;
  /** ISO 8601 timestamp when the diagnostic was recorded. */
  readonly timestamp: IsoTimestamp;
  /** Optional contextual details for debugging. */
  readonly context?: Readonly<Record<string, unknown>>;
}

/**
 * Error raised outside any individual test (runner, worker, or global setup failures).
 */
export interface GlobalExecutionError {
  /** Normalized error information. */
  readonly error: ErrorInfo;
  /** Worker index associated with the error, when reported. */
  readonly workerIndex?: number;
  /** Parallel worker slot associated with the error, when reported. */
  readonly parallelIndex?: number;
  /** Project name associated with the error, when available. */
  readonly projectName?: string;
  /** ISO 8601 timestamp when the error was observed. */
  readonly timestamp: IsoTimestamp;
}

/**
 * Framework-independent collection of report entities: the input to validation,
 * serialization, and HTML report generation.
 */
export interface ReportDataset {
  /** Report-level metadata stamped with the report schema version. */
  readonly metadata: ReportMetadata;
  /** Executions covered by the report. */
  readonly executions: readonly TestExecution[];
  /** Logical test case definitions. */
  readonly testCases: readonly TestCase[];
  /** Suite hierarchy. */
  readonly suites: readonly TestSuite[];
  /** Per-execution test results, each owning its ordered attempts. */
  readonly results: readonly TestResult[];
  /** Errors raised outside individual tests. */
  readonly globalErrors?: readonly GlobalExecutionError[];
  /** Non-fatal diagnostics recorded during collection. */
  readonly diagnostics?: readonly CollectionDiagnostic[];
  /**
   * Static discovery run merged into this dataset (schema 1.1.0+). Omitted when discovery did not run,
   * so readers can tell "not discovered" apart from "nothing found".
   */
  readonly discovery?: DiscoveryRun;
}
