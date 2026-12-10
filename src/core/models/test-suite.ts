import type {
  ExtensibleMetadata,
  FrameworkId,
  SourceLocation,
  TestLanguage,
} from './common.js';

/**
 * Represents a logical group of test cases or nested child suites.
 */
export interface TestSuite {
  /** Unique identifier for this test suite. */
  readonly id: string;
  /** Display title of the suite. */
  readonly title: string;
  /** Qualified suite title including ancestor suites, omitted when identical to `title` or unavailable. */
  readonly fullTitle?: string;
  /** Identifier of the parent suite, omitted for root-level suites. */
  readonly parentSuiteId?: string;
  /** Ordered identifiers of direct child suites (`[]` for leaf suites). */
  readonly childSuiteIds: readonly string[];
  /** Ordered identifiers of `TestCase` definitions directly belonging to this suite (`[]` if none). */
  readonly testCaseIds: readonly string[];
  /**
   * Source file path containing this suite.
   * Optional because virtual, project-level, or multi-file suites (e.g. packages/namespaces)
   * may not correspond to a single file, or the source file may no longer exist.
   */
  readonly filePath?: string;
  /**
   * Workspace-relative file path containing this suite.
   * Optional for the same reasons as `filePath`.
   */
  readonly relativeFilePath?: string;
  /** Source test framework identifier. */
  readonly framework: FrameworkId;
  /** Programming language of the suite. */
  readonly language: TestLanguage;
  /** Optional source location where the suite is defined. */
  readonly sourceLocation?: SourceLocation;
  /** Optional extensible suite metadata. */
  readonly metadata?: ExtensibleMetadata;
}
