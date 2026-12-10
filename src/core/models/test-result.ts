import type {
  BrowserInfo,
  DurationMs,
  ExtensibleMetadata,
  IsoTimestamp,
  TestStatus,
} from './common.js';
import type { TestAttempt } from './test-attempt.js';

/**
 * Represents the logical outcome of executing a specific `TestCase` within a specific `TestExecution`.
 *
 * Ownership rule: `TestResult` owns aggregate run-level outcome data (overall status,
 * retry count, total duration, overall timestamps, and links to `TestCase`/`TestExecution`).
 * Individual execution details (errors, steps, attachments, per-attempt durations, and
 * attempt-level statuses) are owned exclusively by each `TestAttempt` in `attempts`.
 */
export interface TestResult {
  /** Unique identifier for this test result. */
  readonly id: string;
  /** Identifier of the `TestCase` that was executed. */
  readonly testCaseId: string;
  /** Identifier of the `TestExecution` in which this result occurred. */
  readonly executionId: string;
  /**
   * Optional project or variant name when a `TestCase` executes under multiple projects
   * (e.g., `"chromium"`, `"mobile-safari"`, `"api"`) within the same `TestExecution`.
   */
  readonly projectName?: string;
  /**
   * Optional browser details specific to this test result.
   * Omitted for non-browser tests or when inherited without variation from `TestExecution`.
   */
  readonly browser?: BrowserInfo;
  /** Final normalized outcome status across all attempts for this test result. */
  readonly status: TestStatus;
  /**
   * Native framework-reported status string (e.g., `"xfail"`, `"pending"`, `"error"`).
   * Optional; preserves framework-specific semantics alongside `status`.
   */
  readonly rawStatus?: string;
  /** Total duration across attempts in milliseconds. */
  readonly durationMs: DurationMs;
  /** Overall start timestamp in ISO 8601 format. */
  readonly startedAt: IsoTimestamp;
  /**
   * Overall finish timestamp in ISO 8601 format.
   * Optional when a test was interrupted or the framework omitted an end timestamp.
   */
  readonly finishedAt?: IsoTimestamp;
  /** Number of retries performed (`0` indicates a single initial attempt with no retries). */
  readonly retryCount: number;
  /**
   * Ordered list of all individual execution attempts.
   * Canonical source of per-attempt errors, steps, attachments, durations, and timestamps.
   */
  readonly attempts: readonly TestAttempt[];
  /** Optional extensible result metadata. */
  readonly metadata?: ExtensibleMetadata;
}
