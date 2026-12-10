import type { Attachment } from './attachment.js';
import type {
  DurationMs,
  ErrorInfo,
  ExtensibleMetadata,
  IsoTimestamp,
  TestStatus,
} from './common.js';
import type { TestStep } from './test-step.js';

/**
 * Represents a single execution attempt of a test case, including retries.
 *
 * `TestAttempt` is the canonical owner of individual execution details:
 * attempt-level status, duration, timestamps, errors, steps, and attachments.
 * Each retry produces a distinct `TestAttempt` so earlier diagnostics are never lost.
 */
export interface TestAttempt {
  /** 1-based attempt index (`1` for initial attempt, `2` for first retry, etc.). */
  readonly attemptNumber: number;
  /** Normalized status of this specific attempt. */
  readonly status: TestStatus;
  /**
   * Native framework-reported status for this attempt, if different or useful for diagnostics.
   */
  readonly rawStatus?: string;
  /** Duration of this attempt in milliseconds. */
  readonly durationMs: DurationMs;
  /** Attempt start timestamp in ISO 8601 format. */
  readonly startedAt: IsoTimestamp;
  /**
   * Attempt finish timestamp in ISO 8601 format.
   * Optional when an attempt was interrupted or end time is unavailable.
   */
  readonly finishedAt?: IsoTimestamp;
  /**
   * Errors captured during this attempt.
   * Optional to distinguish unavailable error info (`undefined`) from no errors (`[]`).
   */
  readonly errors?: readonly ErrorInfo[];
  /**
   * Ordered top-level steps executed during this attempt.
   * Optional because not all frameworks report step-level granularity.
   */
  readonly steps?: readonly TestStep[];
  /**
   * File-referenced attachments produced during this attempt.
   * Optional when attachment capture is disabled or unavailable.
   */
  readonly attachments?: readonly Attachment[];
  /** Parallel worker index that executed this attempt, omitted when unavailable. */
  readonly workerIndex?: number;
  /** Optional extensible attempt metadata. */
  readonly metadata?: ExtensibleMetadata;
}
