import type { ReportWrightUserConfig } from '../core/config/types.js';
import type { FrameworkId, SourceLocation, TestLanguage } from '../core/models/common.js';
import type { DiscoveryDiagnostic, DiscoveryRun } from '../core/models/discovery.js';
import type { TestCase } from '../core/models/test-case.js';
import type { TestSuite } from '../core/models/test-suite.js';

/** A test declaration found by static analysis. Titles are always literal text from the source. */
export interface StaticTestDefinition {
  readonly title: string;
  /** 1-based position of the declaration in its file. */
  readonly location: Pick<SourceLocation, 'line' | 'column'>;
  /** Tags declared statically (title tokens and declared tag lists), in framework order. */
  readonly tags: readonly string[];
  /** Declaration modifiers such as `skip`, `fixme`, `fail`, or `only`, including inherited ones. */
  readonly modifiers: readonly string[];
}

/** A titled suite found by static analysis. Untitled groups are flattened into their parent. */
export interface StaticSuiteDefinition {
  readonly title: string;
  readonly location: Pick<SourceLocation, 'line' | 'column'>;
  readonly modifiers: readonly string[];
  readonly suites: readonly StaticSuiteDefinition[];
  readonly tests: readonly StaticTestDefinition[];
}

/** Adapter diagnostic; the engine adds the file path and adapter id. */
export type FileDiagnostic = Omit<DiscoveryDiagnostic, 'relativeFilePath' | 'adapterId'>;

export interface FileDiscoveryInput {
  /** Absolute path of the file. */
  readonly filePath: string;
  /** Root-relative POSIX path, the path used for test identity. */
  readonly relativeFilePath: string;
  readonly language: TestLanguage;
  /** File content. Adapters must only parse it, never evaluate it. */
  readonly source: string;
}

export interface FileDiscoveryContext {
  /**
   * Reads another source file, for example a fixtures module imported by a test file. Returns
   * `undefined` for missing, unreadable, binary, or oversized files and for files outside the
   * discovery root and project base directory. The content is returned as text, never executed.
   */
  readFile(
    filePath: string,
  ): Promise<{ readonly filePath: string; readonly source: string } | undefined>;
  /** Scratch cache shared by one adapter for the duration of a single discovery run. */
  readonly cache: Map<string, unknown>;
}

export interface FileDiscoveryOutput {
  /**
   * `parsed`: the syntax tree was built (the file may still contain no tests).
   * `parse-error`: the file could not be parsed; no tests are reported from it.
   * `not-applicable`: a quick check showed the file cannot declare tests for this framework.
   */
  readonly status: 'parsed' | 'parse-error' | 'not-applicable';
  /** Top-level suites, in source order. */
  readonly suites: readonly StaticSuiteDefinition[];
  /** Top-level tests, in source order. */
  readonly tests: readonly StaticTestDefinition[];
  readonly diagnostics: readonly FileDiagnostic[];
}

/**
 * Static discovery for one framework and its languages. Adapters inspect one file at a time;
 * scanning, exclusions, identity, and merging are handled by the framework-independent engine.
 */
export interface StaticDiscoveryAdapter {
  readonly id: string;
  readonly name: string;
  readonly framework: FrameworkId;
  readonly languages: readonly TestLanguage[];
  /** Language of a file this adapter can inspect, decided from its path alone, else `undefined`. */
  languageOf(relativeFilePath: string): TestLanguage | undefined;
  discoverFile(
    input: FileDiscoveryInput,
    context: FileDiscoveryContext,
  ): Promise<FileDiscoveryOutput>;
}

/**
 * Options for `discoverTests`: ReportWright configuration (its `discovery`, `exclude`, and
 * `outputDir` settings apply) plus where to resolve relative paths and which adapters to run.
 */
export interface DiscoverTestsOptions extends ReportWrightUserConfig {
  /** Base directory for a relative `discovery.rootDir` and `outputDir`. Defaults to `process.cwd()`. */
  readonly baseDir?: string;
  /** Discovery adapters to run. Defaults to the built-in Playwright JavaScript/TypeScript adapter. */
  readonly discoveryAdapters?: readonly StaticDiscoveryAdapter[];
}

/** Result of `discoverTests`: discovered entities plus the run description stored in reports. */
export interface DiscoveryResult extends DiscoveryRun {
  /** Absolute path of the scanned root directory. */
  readonly rootPath: string;
  readonly testCases: readonly TestCase[];
  readonly suites: readonly TestSuite[];
}
