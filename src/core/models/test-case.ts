import type {
  DiscoveryMetadata,
  ExtensibleMetadata,
  FrameworkId,
  SourceLocation,
  TestLanguage,
} from './common.js';

/**
 * Represents a framework-independent test definition, decoupled from execution results.
 * A single `TestCase` may have zero execution results (discovered only) or many
 * `TestResult` records across multiple `TestExecution` runs and projects.
 */
export interface TestCase {
  /** Unique identifier for this test case within a report or inventory. */
  readonly id: string;
  /**
   * Stable cross-execution identifier (e.g., deterministic hash of path + suite + title).
   * Optional because not all adapters or historical sources can guarantee stability across renames.
   */
  readonly stableId?: string;
  /** Short title of the test case. */
  readonly title: string;
  /** Fully qualified title including file or suite context. */
  readonly fullTitle: string;
  /**
   * Absolute or canonical source file path.
   * Optional because a test from an earlier execution may remain reportable even after
   * its source file is deleted, or a framework adapter may not expose filesystem paths.
   */
  readonly filePath?: string;
  /**
   * Workspace-relative source file path.
   * Optional for the same reasons as `filePath`.
   */
  readonly relativeFilePath?: string;
  /** Programming language in which the test is written. */
  readonly language: TestLanguage;
  /** Source test framework identifier. */
  readonly framework: FrameworkId;
  /** Ordered suite titles from outermost to innermost (`[]` for top-level tests). */
  readonly suiteHierarchy: readonly string[];
  /** Identifier of the immediate parent `TestSuite`, omitted when the test is not in a suite. */
  readonly suiteId?: string;
  /** Normalized tags, markers, or annotations (`[]` when none are declared). */
  readonly tags: readonly string[];
  /**
   * Location of the test definition in source code.
   * Optional because line/column info may be unavailable for deleted files or certain adapters.
   */
  readonly sourceLocation?: SourceLocation;
  /**
   * Metadata from test discovery.
   * Optional because a `TestCase` may be synthesized solely from execution results.
   */
  readonly discovery?: DiscoveryMetadata;
  /** Optional extensible metadata for adapter-specific annotations. */
  readonly metadata?: ExtensibleMetadata;
}
