/**
 * ISO 8601 timestamp string (recommended UTC format, e.g. `2026-12-10T08:30:00.000Z`).
 */
export type IsoTimestamp = string;

/**
 * Duration measured in non-negative milliseconds.
 */
export type DurationMs = number;

/**
 * Programming language in which a test or suite is authored.
 * Open to custom language strings while providing autocomplete for primary targets.
 */
export type TestLanguage =
  | 'typescript'
  | 'javascript'
  | 'python'
  | 'java'
  | 'csharp'
  | 'php'
  | 'ruby'
  | (string & {});

/**
 * Identifier for a test framework.
 * Open to custom framework identifiers while preserving autocomplete for built-in targets.
 */
export type FrameworkId =
  | 'playwright'
  | 'pytest'
  | 'junit'
  | 'nunit'
  | 'xunit'
  | 'phpunit'
  | 'rspec'
  | (string & {});

/**
 * Extensible key-value metadata container for framework-specific or custom attributes.
 * Avoids unrestricted `any` while allowing structured metadata extensions.
 */
export type ExtensibleMetadata = Readonly<Record<string, unknown>>;

/**
 * Normalized test and step execution status across heterogeneous test frameworks.
 * Frameworks with additional semantics (e.g. pytest `xfail` or RSpec `pending`) can
 * preserve their native value in `rawStatus` alongside this normalized status.
 */
export type TestStatus =
  | 'passed'
  | 'failed'
  | 'skipped'
  | 'timedOut'
  | 'interrupted'
  | 'expectedFailure'
  | 'unknown';

/**
 * Metadata describing the test framework used to define or execute tests.
 */
export interface FrameworkInfo {
  /** Normalized framework identifier. */
  readonly id: FrameworkId;
  /** Human-readable framework name (e.g., `"Playwright Test"`, `"pytest"`). */
  readonly name: string;
  /** Framework version string, omitted when unavailable from the adapter. */
  readonly version?: string;
  /** Optional framework-specific metadata. */
  readonly metadata?: ExtensibleMetadata;
}

/**
 * Execution environment and CI context details.
 */
export interface EnvironmentInfo {
  /** Logical environment name (e.g., `"local"`, `"ci"`, `"staging"`). Omitted when unspecified. */
  readonly name?: string;
  /** Indicates whether execution ran in a CI system. Omitted when unknown. */
  readonly ci?: boolean;
  /** Name of the CI provider (e.g., `"GitHub Actions"`). Omitted outside CI or when unknown. */
  readonly ciProvider?: string;
  /** Source control branch name, omitted when unavailable. */
  readonly branch?: string;
  /** Source control commit SHA, omitted when unavailable. */
  readonly commitSha?: string;
  /** CI build or workflow run identifier, omitted when unavailable. */
  readonly buildId?: string;
  /** Selected safe environment variables captured for reporting. Omitted when not collected. */
  readonly variables?: Readonly<Record<string, string>>;
  /** Optional environment-specific metadata. */
  readonly metadata?: ExtensibleMetadata;
}

/**
 * Operating system details for a test execution.
 */
export interface OperatingSystemInfo {
  /** Platform identifier (e.g., `"linux"`, `"win32"`, `"darwin"`). */
  readonly platform: string;
  /** Human-readable OS name (e.g., `"Windows 11"`, `"Ubuntu 24.04"`). Omitted when unavailable. */
  readonly name?: string;
  /** OS kernel or version string, omitted when unavailable. */
  readonly release?: string;
  /** CPU architecture (e.g., `"x64"`, `"arm64"`). Omitted when unavailable. */
  readonly arch?: string;
}

/**
 * Language runtime details for a test execution (e.g., Node.js, Python, JVM, .NET).
 */
export interface RuntimeInfo {
  /** Runtime name (e.g., `"node"`, `"python"`, `"jvm"`, `"dotnet"`). */
  readonly name: string;
  /** Runtime version string, omitted when unavailable. */
  readonly version?: string;
  /** Optional runtime-specific metadata. */
  readonly metadata?: ExtensibleMetadata;
}

/**
 * Browser details for UI/E2E test executions.
 */
export interface BrowserInfo {
  /** Browser name or engine (e.g., `"chromium"`, `"firefox"`, `"webkit"`, `"chrome"`). */
  readonly name: string;
  /** Browser version string, omitted when unavailable. */
  readonly version?: string;
  /** Browser release channel (e.g., `"stable"`, `"beta"`, `"msedge"`). Omitted when unused. */
  readonly channel?: string;
  /** Whether the browser ran headless. Omitted when unknown or not applicable. */
  readonly headless?: boolean;
  /** Optional browser launch or capability metadata. */
  readonly metadata?: ExtensibleMetadata;
}

/**
 * Location within a source file.
 */
export interface SourceLocation {
  /** Source file path when the location is reported independently of a parent entity. */
  readonly filePath?: string;
  /** 1-based starting line number. */
  readonly line: number;
  /** 1-based starting column number, omitted when the framework only tracks lines. */
  readonly column?: number;
  /** Optional 1-based ending line number. */
  readonly endLine?: number;
  /** Optional 1-based ending column number. */
  readonly endColumn?: number;
}

/**
 * Normalized failure or exception information captured during execution.
 */
export interface ErrorInfo {
  /** Primary error message. */
  readonly message: string;
  /** Error class or exception type name (e.g., `"AssertionError"`). Omitted when unavailable. */
  readonly name?: string;
  /** Stack trace string, omitted when unavailable or stripped. */
  readonly stack?: string;
  /** Source location where the error occurred, omitted when unavailable. */
  readonly location?: SourceLocation;
  /** Expected value representation for assertion failures, omitted when not applicable. */
  readonly expected?: string;
  /** Actual value representation for assertion failures, omitted when not applicable. */
  readonly actual?: string;
  /** Assertion matcher or operator name, omitted when not applicable. */
  readonly matcher?: string;
  /** Code frame or excerpt around the failure location, omitted when unavailable. */
  readonly snippet?: string;
  /** Nested underlying cause error, omitted when absent. */
  readonly cause?: ErrorInfo;
  /** Optional framework-specific error metadata. */
  readonly metadata?: ExtensibleMetadata;
}

/**
 * Metadata recorded when a test case is discovered or reconciled with source files.
 */
export interface DiscoveryMetadata {
  /** Timestamp when discovery observed this test case, omitted if unknown. */
  readonly discoveredAt?: IsoTimestamp;
  /**
   * Indicates whether the test source file currently exists on disk.
   * Useful for distinguishing active tests from historical executed tests whose source was removed.
   */
  readonly sourceAvailable?: boolean;
  /** How the test definition was obtained (static parsing, execution output, or both). */
  readonly discoverySource?: 'static' | 'execution' | 'hybrid' | (string & {});
  /** Identifier of the discovery adapter that produced this definition, omitted if manual/unknown. */
  readonly adapterId?: string;
  /** Framework-native test identifier, omitted when the framework does not assign one. */
  readonly externalId?: string;
  /** Optional adapter-specific discovery metadata. */
  readonly metadata?: ExtensibleMetadata;
}

/**
 * Execution-level runner configuration and telemetry metadata.
 */
export interface ExecutionMetadata {
  /** Number of parallel workers used, omitted when sequential or unreported. */
  readonly workers?: number;
  /** Configured maximum retry count per test, omitted when unreported. */
  readonly maxRetries?: number;
  /** Shard coordinates if the run was sharded across CI jobs, omitted when unsharded. */
  readonly shard?: {
    readonly current: number;
    readonly total: number;
  };
  /** CLI command used to launch the run, omitted when unavailable. */
  readonly command?: string;
  /** Execution-level filter tags or grep expressions, omitted when unused. */
  readonly tags?: readonly string[];
  /** Optional framework-specific execution metadata. */
  readonly metadata?: ExtensibleMetadata;
}
