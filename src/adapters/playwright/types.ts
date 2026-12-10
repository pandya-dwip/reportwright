import type { FullResult } from '@playwright/test/reporter';

import type { ReportWrightUserConfig } from '../../core/config/types.js';
import type { ErrorInfo } from '../../core/models/common.js';
import type { ReportMetadata } from '../../core/models/report-metadata.js';
import type { TestCase } from '../../core/models/test-case.js';
import type { TestExecution } from '../../core/models/test-execution.js';
import type { TestResult } from '../../core/models/test-result.js';
import type { TestSuite } from '../../core/models/test-suite.js';
import type { AdapterRegistry } from '../registry/adapter-registry.js';

/**
 * Global error captured outside individual test cases via Playwright's `onError` hook.
 */
export interface PlaywrightGlobalError {
  /** Normalized error information. */
  readonly error: ErrorInfo;
  /** Worker index associated with the error, when provided by Playwright. */
  readonly workerIndex?: number;
  /** Parallel worker slot associated with the error, when provided by Playwright. */
  readonly parallelIndex?: number;
  /** Project name associated with the worker, when available. */
  readonly projectName?: string;
  /** ISO 8601 timestamp when the reporter observed the error. */
  readonly timestamp: string;
}

/**
 * Non-fatal diagnostic recorded during Playwright execution collection.
 */
export interface PlaywrightCollectionDiagnostic {
  /** Machine-readable diagnostic code (e.g., `"ATTACHMENT_FILE_MISSING"`). */
  readonly code: string;
  /** Human-readable diagnostic message. */
  readonly message: string;
  /** ISO 8601 timestamp when the diagnostic was recorded. */
  readonly timestamp: string;
  /** Optional contextual details for debugging. */
  readonly context?: Readonly<Record<string, unknown>>;
}

/**
 * Immutable snapshot of all ReportWright domain entities collected from a Playwright test run.
 */
export interface PlaywrightExecutionDataset {
  /** Report-level metadata stamped with the current ReportWright schema version. */
  readonly metadata: ReportMetadata;
  /** Primary normalized execution record for the Playwright run. */
  readonly execution: TestExecution;
  /** Collection of executions covered by this dataset. */
  readonly executions: readonly TestExecution[];
  /** Deduplicated logical test case definitions discovered/executed during the run. */
  readonly testCases: readonly TestCase[];
  /** Normalized suite hierarchy (root, project, file, and describe suites). */
  readonly suites: readonly TestSuite[];
  /** Normalized per-test/per-project results containing ordered `TestAttempt` records. */
  readonly results: readonly TestResult[];
  /** Global errors captured outside individual test executions. */
  readonly globalErrors: readonly PlaywrightGlobalError[];
  /** Non-fatal diagnostics recorded during collection. */
  readonly diagnostics: readonly PlaywrightCollectionDiagnostic[];
  /** Overall run status reported by Playwright's `onEnd`. */
  readonly executionStatus: FullResult['status'] | 'unknown';
}

/**
 * Configuration options accepted by `ReportWrightPlaywrightReporter`.
 * Extends `ReportWrightUserConfig` so reporter configuration uses the existing M2 config system.
 */
export interface PlaywrightReporterOptions extends ReportWrightUserConfig {
  /** Enables or disables ReportWright collection for this run. Defaults to `true`. */
  readonly enabled?: boolean;
  /** Optional callback invoked once when the run finalizes and the dataset is ready. */
  readonly onComplete?: (dataset: PlaywrightExecutionDataset) => void | Promise<void>;
  /** Optional adapter registry to register the Playwright adapter against explicitly. */
  readonly registry?: AdapterRegistry;
  /** Optional explicit execution ID override. */
  readonly executionId?: string;
  /** Optional explicit report ID override. */
  readonly reportId?: string;
}
