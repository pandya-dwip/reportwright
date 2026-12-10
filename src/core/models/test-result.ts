import type {
  Attachment,
} from './attachment.js';
import type {
  BrowserInfo,
  DurationMs,
  ErrorInfo,
  ExtensibleMetadata,
  IsoTimestamp,
  TestStatus,
} from './common.js';
import type { TestAttempt } from './test-attempt.js';
import type { TestStep } from './test-step.js';

/**
 * Represents the outcome of executing a specific `TestCase` within a specific `TestExecution`.
 * Preserves full retry history in `attempts` rather than overwriting earlier attempts.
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
  /** Final normalized outcome status for this test result. */
  readonly status: TestStatus;
  /**
   * Native framework-reported status string (e.g., `"xfail"`, `"pending"`, `"error"`).
   * Optional; preserves framework-specific semantics alongside `status`.
   */
  readonly rawStatus?: string;
  /** Total duration in milliseconds. */
  readonly durationMs: DurationMs;
  /** Start timestamp in ISO 8601 format. */
  readonly startedAt: IsoTimestamp;
  /**
   * Finish timestamp in ISO 8601 format.
   * Optional when a test was interrupted or the framework omitted an end timestamp.
   */
  readonly finishedAt?: IsoTimestamp;
  /** Number of retries performed (`0` indicates a single initial attempt with no retries). */
  readonly retryCount: number;
  /** Ordered list of all individual execution attempts, preserving retry history. */
  readonly attempts: readonly TestAttempt[];
  /**
   * Result-level or final error details.
   * Optional to distinguish unavailable error capture (`undefined`) from zero errors (`[]`).
   */
  readonly errors?: readonly ErrorInfo[];
  /**
   * Result-level test steps (typically from the final attempt or flat framework reporters).
   * Optional because some frameworks do not emit step trees or steps may live exclusively on `attempts`.
   */
  readonly steps?: readonly TestStep[];
  /**
   * Result-level attachments (references only; no large binary data).
   * Optional because attachments may be disabled, unavailable, or stored per attempt.
   */
  readonly attachments?: readonly Attachment[];
  /** Optional extensible result metadata. */
  readonly metadata?: ExtensibleMetadata;
}
