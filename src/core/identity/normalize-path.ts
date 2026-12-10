const WINDOWS_DRIVE_PATTERN = /^[a-zA-Z]:/;

/**
 * Normalizes a project-relative file path into a deterministic POSIX-style path.
 *
 * - Converts Windows backslashes (`\`) to forward slashes (`/`).
 * - Resolves `.` and internal `..` segments and collapses duplicate slashes.
 * - Rejects empty paths, absolute paths (POSIX `/...`, Windows `C:\...`, UNC `\\...`),
 *   and paths that escape above the project root.
 */
export function normalizeRelativePath(filePath: string): string {
  const trimmed = filePath.trim();
  if (trimmed.length === 0) {
    throw new Error('Relative file path must be a non-empty string.');
  }

  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\\\') ||
    WINDOWS_DRIVE_PATTERN.test(trimmed)
  ) {
    throw new Error(
      `Expected a project-relative file path, but received an absolute path: "${filePath}".`,
    );
  }

  const posixSlashes = trimmed.replaceAll('\\', '/');
  const rawSegments = posixSlashes.split('/');
  const normalizedSegments: string[] = [];

  for (const segment of rawSegments) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (normalizedSegments.length === 0) {
        throw new Error(`Relative file path cannot escape above the project root: "${filePath}".`);
      }
      normalizedSegments.pop();
      continue;
    }
    normalizedSegments.push(segment);
  }

  if (normalizedSegments.length === 0) {
    throw new Error(`Relative file path "${filePath}" resolved to an empty path.`);
  }

  return normalizedSegments.join('/');
}
