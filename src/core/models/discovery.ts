import type { FrameworkId, IsoTimestamp, SourceLocation, TestLanguage } from './common.js';

/** Severity of a discovery diagnostic. `error` means discovery could not run as configured. */
export type DiscoveryDiagnosticSeverity = 'error' | 'warning' | 'info';

/**
 * Problem or notable situation recorded during static test discovery
 * (unreadable files, parse errors, dynamic declarations that cannot be resolved statically, ...).
 */
export interface DiscoveryDiagnostic {
  /** Machine-readable code (e.g., `"PARSE_ERROR"`, `"DYNAMIC_TEST_TITLE"`). */
  readonly code: string;
  readonly severity: DiscoveryDiagnosticSeverity;
  readonly message: string;
  /** Root-relative POSIX path of the file concerned, when the diagnostic relates to one file. */
  readonly relativeFilePath?: string;
  /** Location in that file, when known. */
  readonly location?: SourceLocation;
  /** Discovery adapter that reported the diagnostic, when relevant. */
  readonly adapterId?: string;
}

/**
 * File and test counts from one discovery scan.
 * `filesScanned = filesUnsupported + filesOutOfScope + filesSkipped + filesInspected`.
 */
export interface DiscoveryScanSummary {
  /** Files found under the root directory that were not excluded. */
  readonly filesScanned: number;
  /** Files skipped by exclusion patterns (files inside excluded directories are not counted). */
  readonly filesExcluded: number;
  /** Directories skipped by exclusion patterns, the report output directory, or report markers. */
  readonly directoriesExcluded: number;
  /** Files no discovery adapter can inspect (other languages, assets, declaration files). */
  readonly filesUnsupported: number;
  /** Supported files filtered out by the discovery scope, `testMatch`, or `languages`. */
  readonly filesOutOfScope: number;
  /** Files that could not be inspected: unreadable, too large, binary, or symbolic links. */
  readonly filesSkipped: number;
  /** Files read and checked by a discovery adapter. */
  readonly filesInspected: number;
  /** Inspected files whose syntax tree was built successfully. */
  readonly filesParsed: number;
  /** Inspected files that could not be parsed; no tests are reported from them. */
  readonly filesWithParseErrors: number;
  /** Files that contain at least one discovered test. */
  readonly filesWithTests: number;
  readonly testsDiscovered: number;
  readonly suitesDiscovered: number;
}

/** Discovery adapter that took part in a discovery run. */
export interface DiscoveryAdapterInfo {
  readonly id: string;
  readonly name: string;
  readonly framework: FrameworkId;
  readonly languages: readonly TestLanguage[];
}

/** Description of one static discovery run, stored in a report dataset alongside execution data. */
export interface DiscoveryRun {
  /** Scanned root directory, relative to the project base directory when inside it. */
  readonly rootDir: string;
  /** Discovery scope that was applied (`workspace` or `paths`). */
  readonly scope: string;
  readonly adapters: readonly DiscoveryAdapterInfo[];
  readonly startedAt: IsoTimestamp;
  readonly durationMs: number;
  readonly summary: DiscoveryScanSummary;
  /** Diagnostics, capped per code; see `omittedDiagnostics`. */
  readonly diagnostics: readonly DiscoveryDiagnostic[];
  /** Number of diagnostics left out because their code exceeded the per-code limit. */
  readonly omittedDiagnostics: number;
}
