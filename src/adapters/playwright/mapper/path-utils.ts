import path from 'node:path';
import type { Location } from '@playwright/test/reporter';

import { normalizeRelativePath } from '../../../core/identity/normalize-path.js';
import type { SourceLocation } from '../../../core/models/common.js';

/**
 * Safely computes a normalized project-relative POSIX path from `rootDir` and `filePath`.
 * Returns `undefined` if `filePath` is outside `rootDir` or cannot be normalized.
 */
export function tryResolveRelativePath(
  filePath: string | undefined,
  rootDir: string | undefined,
): string | undefined {
  if (filePath === undefined || filePath.trim().length === 0) {
    return undefined;
  }

  if (rootDir === undefined || rootDir.trim().length === 0) {
    try {
      return normalizeRelativePath(filePath);
    } catch {
      return undefined;
    }
  }

  const relative = path.relative(rootDir, filePath);
  if (relative.length === 0 || relative.startsWith('..') || path.isAbsolute(relative)) {
    return undefined;
  }

  try {
    return normalizeRelativePath(relative);
  } catch {
    return undefined;
  }
}

/**
 * Maps a Playwright `Location` into a ReportWright `SourceLocation`.
 */
export function mapPlaywrightLocation(
  location: Location | undefined,
  rootDir?: string,
): SourceLocation | undefined {
  if (location === undefined) {
    return undefined;
  }

  const relative = tryResolveRelativePath(location.file, rootDir);
  const resolvedPath = relative ?? (location.file.trim().length > 0 ? location.file : undefined);

  return {
    ...(resolvedPath !== undefined ? { filePath: resolvedPath } : {}),
    line: location.line,
    column: location.column,
  };
}
