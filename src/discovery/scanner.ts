import fs from 'node:fs/promises';
import path from 'node:path';

import type { DiscoveryDiagnostic } from '../core/models/discovery.js';

/** Files larger than this are not inspected (generated bundles, fixtures, or non-source data). */
export const MAX_SOURCE_FILE_BYTES = 2 * 1024 * 1024;
/** Marker written by the report generator; directories containing it are generated reports. */
const REPORT_MARKER = '.reportwright';
const BINARY_SNIFF_BYTES = 8000;

export interface ScannedFile {
  /** Absolute path below the real (symlink-resolved) root directory. */
  readonly filePath: string;
  /** Root-relative POSIX path. */
  readonly relativeFilePath: string;
}

export interface ScanOptions {
  readonly rootDir: string;
  /** Exclusion test for root-relative POSIX paths of files and directories. */
  readonly isExcluded: (relativePath: string) => boolean;
  /** Absolute directories that are never scanned (for example the report output directory). */
  readonly excludedDirs: readonly string[];
}

export interface ScanResult {
  /** Real path of the root directory, or `undefined` when it cannot be scanned. */
  readonly realRoot: string | undefined;
  /** Candidate files sorted by relative path. */
  readonly files: readonly ScannedFile[];
  readonly filesExcluded: number;
  readonly directoriesExcluded: number;
  /** Symbolic links and other non-regular entries that were not followed. */
  readonly entriesSkipped: number;
  readonly diagnostics: readonly DiscoveryDiagnostic[];
}

export function isInside(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function errorMessage(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code ?? (error instanceof Error ? error.message : String(error));
}

/**
 * Lists files below `rootDir` without following symbolic links. A link whose target lies inside the
 * root is already reached through its real path, and a target outside would escape the root, so
 * links are never traversed. This also rules out symlink cycles and duplicate files.
 */
export async function scanDirectory(options: ScanOptions): Promise<ScanResult> {
  const diagnostics: DiscoveryDiagnostic[] = [];
  const files: ScannedFile[] = [];
  let filesExcluded = 0;
  let directoriesExcluded = 0;
  let entriesSkipped = 0;

  let realRoot: string;
  try {
    realRoot = await fs.realpath(options.rootDir);
    if (!(await fs.stat(realRoot)).isDirectory()) {
      diagnostics.push({
        code: 'ROOT_NOT_A_DIRECTORY',
        severity: 'error',
        message: `Discovery root "${options.rootDir}" is not a directory.`,
      });
      return {
        realRoot: undefined,
        files,
        filesExcluded,
        directoriesExcluded,
        entriesSkipped,
        diagnostics,
      };
    }
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    diagnostics.push({
      code: missing ? 'ROOT_NOT_FOUND' : 'ROOT_NOT_READABLE',
      severity: 'error',
      message: missing
        ? `Discovery root "${options.rootDir}" does not exist.`
        : `Discovery root "${options.rootDir}" cannot be read (${errorMessage(error)}).`,
    });
    return {
      realRoot: undefined,
      files,
      filesExcluded,
      directoriesExcluded,
      entriesSkipped,
      diagnostics,
    };
  }

  // The walk below runs on real paths, so excluded directories are compared as real paths too.
  // A lexical path can name the same directory differently: a Windows 8.3 short name
  // (C:\Users\RUNNER~1), a symlinked ancestor (macOS /var -> /private/var), or another case.
  const excludedDirs = await Promise.all(
    options.excludedDirs.map((dir) => fs.realpath(dir).catch(() => path.resolve(dir))),
  );
  const pending: { absolute: string; relative: string }[] = [{ absolute: realRoot, relative: '' }];

  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    let entries;
    try {
      entries = await fs.readdir(next.absolute, { withFileTypes: true });
    } catch (error) {
      diagnostics.push({
        code: 'DIRECTORY_READ_ERROR',
        severity: 'warning',
        message: `Directory could not be read (${errorMessage(error)}); its files were not scanned.`,
        relativeFilePath: next.relative === '' ? '.' : next.relative,
      });
      continue;
    }
    if (next.relative !== '' && entries.some((entry) => entry.name === REPORT_MARKER)) {
      directoriesExcluded += 1; // a generated ReportWright report
      continue;
    }
    for (const entry of entries) {
      const relative = next.relative === '' ? entry.name : `${next.relative}/${entry.name}`;
      const absolute = path.join(next.absolute, entry.name);
      if (entry.isDirectory()) {
        if (
          options.isExcluded(relative) ||
          excludedDirs.some((dir) => path.relative(dir, absolute) === '')
        ) {
          directoriesExcluded += 1;
        } else {
          pending.push({ absolute, relative });
        }
      } else if (entry.isFile()) {
        if (options.isExcluded(relative)) {
          filesExcluded += 1;
        } else {
          files.push({ filePath: absolute, relativeFilePath: relative });
        }
      } else {
        entriesSkipped += 1;
        if (entry.isSymbolicLink() && !options.isExcluded(relative)) {
          const target = await fs.realpath(absolute).catch(() => undefined);
          if (target !== undefined && !isInside(realRoot, target)) {
            diagnostics.push({
              code: 'SYMLINK_OUTSIDE_ROOT',
              severity: 'info',
              message: 'Symbolic link points outside the discovery root and was not followed.',
              relativeFilePath: relative,
            });
          }
        }
      }
    }
  }

  files.sort((a, b) =>
    a.relativeFilePath < b.relativeFilePath ? -1 : a.relativeFilePath > b.relativeFilePath ? 1 : 0,
  );
  return { realRoot, files, filesExcluded, directoriesExcluded, entriesSkipped, diagnostics };
}

export type SourceReadResult =
  | { readonly ok: true; readonly source: string }
  | {
      readonly ok: false;
      readonly reason: 'too-large' | 'binary' | 'unreadable';
      readonly detail: string;
    };

/** Reads a UTF-8 source file, refusing large and binary files. The content is never evaluated. */
export async function readSourceFile(filePath: string): Promise<SourceReadResult> {
  try {
    const { size } = await fs.stat(filePath);
    if (size > MAX_SOURCE_FILE_BYTES) {
      return { ok: false, reason: 'too-large', detail: `${String(size)} bytes` };
    }
    const bytes = await fs.readFile(filePath);
    if (bytes.subarray(0, BINARY_SNIFF_BYTES).includes(0)) {
      return { ok: false, reason: 'binary', detail: 'contains NUL bytes' };
    }
    // TextDecoder drops a leading byte-order mark.
    return { ok: true, source: new TextDecoder('utf-8').decode(bytes) };
  } catch (error) {
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }
}
