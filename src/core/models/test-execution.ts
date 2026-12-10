import type {
  BrowserInfo,
  DurationMs,
  EnvironmentInfo,
  ExecutionMetadata,
  FrameworkInfo,
  IsoTimestamp,
  OperatingSystemInfo,
  RuntimeInfo,
} from './common.js';

/**
 * Represents a single test execution run across one or more projects/browsers.
 * Links to `TestResult` records via `resultIds` to avoid duplicating result payloads.
 */
export interface TestExecution {
  /** Unique identifier for this test execution run. */
  readonly id: string;
  /** Primary project name associated with this execution. */
  readonly projectName: string;
  /**
   * Optional list of project/target names included in a multi-project execution.
   * Omitted for single-project runs or when project breakdown is unavailable.
   */
  readonly projects?: readonly string[];
  /** Human-readable report title for this execution. */
  readonly reportTitle: string;
  /** Execution start timestamp in ISO 8601 format. */
  readonly startedAt: IsoTimestamp;
  /**
   * Execution completion timestamp in ISO 8601 format.
   * Optional because an interrupted run or partial export may lack a finish timestamp.
   */
  readonly finishedAt?: IsoTimestamp;
  /**
   * Total execution duration in milliseconds.
   * Optional when `finishedAt` or runner timing is unavailable.
   */
  readonly durationMs?: DurationMs;
  /** Optional environment and CI context metadata. */
  readonly environment?: EnvironmentInfo;
  /** Host operating system information. */
  readonly operatingSystem: OperatingSystemInfo;
  /** Host language runtime information. */
  readonly runtime: RuntimeInfo;
  /**
   * Primary browser used during execution.
   * Optional because non-browser suites (API, unit tests) or multi-browser runs have no single browser.
   */
  readonly browser?: BrowserInfo;
  /**
   * Collection of browsers used in a multi-browser execution.
   * Optional when only a single browser is used or browsers do not apply.
   */
  readonly browsers?: readonly BrowserInfo[];
  /** Test framework information for this execution. */
  readonly framework: FrameworkInfo;
  /** Optional runner configuration and execution telemetry metadata. */
  readonly metadata?: ExecutionMetadata;
  /** References to `TestResult.id` values produced during this execution (`[]` if zero tests ran). */
  readonly resultIds: readonly string[];
}
