import type {
  DurationMs,
  ErrorInfo,
  ExtensibleMetadata,
  IsoTimestamp,
  SourceLocation,
  TestStatus,
} from './common.js';

/**
 * Represents an individual action, assertion, hook, or logical step inside a test attempt.
 * Supports arbitrary nesting via `parentStepId` and recursive `steps`.
 */
export interface TestStep {
  /** Unique identifier for this step within its attempt or result. */
  readonly id: string;
  /** Human-readable step title. */
  readonly title: string;
  /**
   * Optional step category (e.g., `"action"`, `"expect"`, `"hook"`, `"fixture"`, `"api"`).
   * Omitted when the framework does not classify steps.
   */
  readonly category?: string;
  /** Step duration in milliseconds. */
  readonly durationMs: DurationMs;
  /**
   * Optional step start timestamp in ISO 8601 format.
   * Omitted when the framework only records step durations.
   */
  readonly startedAt?: IsoTimestamp;
  /**
   * Optional step finish timestamp in ISO 8601 format.
   * Omitted when unavailable or when only duration is recorded.
   */
  readonly finishedAt?: IsoTimestamp;
  /** Normalized execution status of this step. */
  readonly status: TestStatus;
  /**
   * Identifier of the parent `TestStep`, omitted for top-level steps.
   */
  readonly parentStepId?: string;
  /**
   * Nested child steps executed within this step.
   * Optional to distinguish steps without child tracking (`undefined`) from leaf steps (`[]`).
   */
  readonly steps?: readonly TestStep[];
  /** Optional source location where this step originated. */
  readonly location?: SourceLocation;
  /** Optional error captured if this step failed. */
  readonly error?: ErrorInfo;
  /** Optional extensible step metadata. */
  readonly metadata?: ExtensibleMetadata;
}
