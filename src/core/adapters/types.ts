import type { ReportWrightConfig } from '../config/types.js';
import type { FrameworkId, TestLanguage } from '../models/common.js';
import type { TestCase } from '../models/test-case.js';
import type { TestExecution } from '../models/test-execution.js';
import type { TestResult } from '../models/test-result.js';
import type { TestSuite } from '../models/test-suite.js';

/**
 * Capabilities declared by a `TestFrameworkAdapter`.
 * Discovery and execution normalization are independent capabilities: an adapter may
 * implement either one, both, or neither.
 */
export interface AdapterCapabilities {
  /** Whether the adapter supports static test discovery. */
  readonly supportsDiscovery: boolean;
  /** Whether the adapter supports normalizing execution results. */
  readonly supportsExecution: boolean;
}

/**
 * Input passed to a framework adapter's discovery capability.
 */
export interface DiscoveryAdapterInput {
  /** Project root directory for discovery. */
  readonly rootDir: string;
  /** Resolved ReportWright configuration. */
  readonly config: ReportWrightConfig;
  /** Optional adapter-specific configuration overrides. */
  readonly adapterOptions?: Readonly<Record<string, unknown>>;
}

/**
 * Normalized output produced by a framework adapter's discovery capability.
 */
export interface DiscoveryAdapterResult {
  /** Discovered test case definitions. */
  readonly testCases: readonly TestCase[];
  /** Discovered test suites. */
  readonly suites: readonly TestSuite[];
}

/**
 * Independent discovery capability contract for a framework adapter.
 */
export interface TestDiscoveryCapability {
  discover(input: DiscoveryAdapterInput): Promise<DiscoveryAdapterResult> | DiscoveryAdapterResult;
}

/**
 * Input passed to a framework adapter's execution normalization capability.
 */
export interface ExecutionAdapterInput {
  /** Unique identifier assigned to this execution run. */
  readonly executionId: string;
  /** Resolved ReportWright configuration. */
  readonly config: ReportWrightConfig;
  /** Adapter-specific raw execution payload. */
  readonly rawData: unknown;
  /** Optional adapter-specific configuration overrides. */
  readonly adapterOptions?: Readonly<Record<string, unknown>>;
}

/**
 * Normalized output produced by a framework adapter's execution capability.
 */
export interface ExecutionAdapterResult {
  /** Normalized test execution summary. */
  readonly execution: TestExecution;
  /** Test case definitions referenced by execution results. */
  readonly testCases: readonly TestCase[];
  /** Test suites associated with the execution. */
  readonly suites: readonly TestSuite[];
  /** Normalized test results containing per-attempt details. */
  readonly results: readonly TestResult[];
}

/**
 * Independent execution-result normalization contract for a framework adapter.
 */
export interface TestExecutionCapability {
  normalizeExecution(
    input: ExecutionAdapterInput,
  ): Promise<ExecutionAdapterResult> | ExecutionAdapterResult;
}

/**
 * Framework-agnostic contract implemented by ReportWright test framework adapters.
 */
export interface TestFrameworkAdapter {
  /** Canonical framework identifier (e.g., `"playwright"`, `"pytest"`, `"junit"`). */
  readonly id: FrameworkId;
  /** Human-readable framework name (e.g., `"Playwright Test"`). */
  readonly name: string;
  /** Programming languages supported by this adapter. */
  readonly languages: readonly TestLanguage[];
  /** Optional adapter package or contract version. */
  readonly version?: string;
  /** Capabilities supported by this adapter. */
  readonly capabilities: AdapterCapabilities;
  /** Discovery capability implementation, required when `capabilities.supportsDiscovery` is `true`. */
  readonly discovery?: TestDiscoveryCapability;
  /** Execution capability implementation, required when `capabilities.supportsExecution` is `true`. */
  readonly execution?: TestExecutionCapability;
}
