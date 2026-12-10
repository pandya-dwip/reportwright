import { createHash } from 'node:crypto';

import type { FrameworkId, SourceLocation } from '../models/common.js';
import { normalizeRelativePath } from './normalize-path.js';

/**
 * Inputs used to derive a deterministic, execution-independent `TestCase` identity.
 * Browser names, project names, execution IDs, and report IDs are intentionally excluded.
 */
export interface StableTestIdentityInput {
  /** Framework identifier (e.g., `"playwright"`, `"pytest"`). */
  readonly framework: FrameworkId;
  /** Project-relative source file path (normalized across Windows/POSIX separators). */
  readonly relativeFilePath: string;
  /** Ordered suite titles from outermost to innermost. */
  readonly suiteHierarchy: readonly string[];
  /** Fully qualified test title. */
  readonly fullTitle: string;
  /**
   * Optional source location used strictly as a disambiguator when duplicate tests exist
   * in the same file and suite hierarchy.
   */
  readonly sourceLocation?: Pick<SourceLocation, 'line' | 'column'>;
}

/**
 * Builds the canonical, human-inspectable identity string for a logical test case.
 */
export function createCanonicalTestIdentity(input: StableTestIdentityInput): string {
  const framework = input.framework.trim();
  if (framework.length === 0) {
    throw new Error('Framework identifier is required to build a stable test identity.');
  }

  const fullTitle = input.fullTitle.trim();
  if (fullTitle.length === 0) {
    throw new Error('Test fullTitle is required to build a stable test identity.');
  }

  const normalizedPath = normalizeRelativePath(input.relativeFilePath);
  const normalizedSuites = input.suiteHierarchy.map((suite) => suite.trim());

  const parts: unknown[] = [framework, normalizedPath, normalizedSuites, fullTitle];

  if (input.sourceLocation !== undefined) {
    parts.push({
      line: input.sourceLocation.line,
      ...(input.sourceLocation.column !== undefined ? { column: input.sourceLocation.column } : {}),
    });
  }

  return JSON.stringify(parts);
}

/**
 * Generates a compact, deterministic test case ID (`tc_<24-hex>`) from canonical test identity.
 * Stable across executions, browsers, operating systems, and report generations.
 */
export function createStableTestCaseId(input: StableTestIdentityInput): string {
  const canonical = createCanonicalTestIdentity(input);
  const digest = createHash('sha256').update(canonical, 'utf8').digest('hex');
  return `tc_${digest.slice(0, 24)}`;
}
