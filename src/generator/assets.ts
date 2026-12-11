import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { AttachmentConfig } from '../core/config/types.js';
import type { Attachment } from '../core/models/attachment.js';
import type { TestAttempt } from '../core/models/test-attempt.js';
import type { TestResult } from '../core/models/test-result.js';
import {
  ReportGenerationError,
  type AttachmentAssetStatus,
  type ReportAssetInfo,
  type ReportIssue,
} from './types.js';

/** Maximum bytes of a text attachment embedded as an inline preview. */
export const PREVIEW_LIMIT_BYTES = 64 * 1024;
/** Maximum total bytes of inline previews embedded in one report. */
const PREVIEW_BUDGET_BYTES = 8 * 1024 * 1024;

const EXTENSION_BY_CONTENT_TYPE: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'video/webm': '.webm',
  'video/mp4': '.mp4',
  'application/zip': '.zip',
  'application/json': '.json',
  'application/xml': '.xml',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'text/html': '.html',
  'text/markdown': '.md',
};

/** Content a browser could execute when the file is opened directly. */
const ACTIVE_EXTENSIONS = new Set(['.html', '.htm', '.xhtml', '.svg', '.xml', '.js', '.mjs']);
const ACTIVE_CONTENT_TYPE = /html|svg|javascript|ecmascript|xml/i;

const TEXT_TYPES = new Set(['text', 'log', 'json', 'api-request', 'api-response']);

export interface ProcessAttachmentsInput {
  readonly results: readonly TestResult[];
  /** Absolute report directory. */
  readonly outputDir: string;
  readonly config: AttachmentConfig;
  /** Base directory for relative attachment paths. */
  readonly baseDir: string;
  readonly bodies?: ReadonlyMap<string, Uint8Array>;
}

export interface ProcessAttachmentsOutput {
  /** Results with attachment ids de-duplicated and references rewritten to report paths. */
  readonly results: TestResult[];
  readonly assets: Record<string, ReportAssetInfo>;
  readonly warnings: ReportIssue[];
}

function sanitizeBaseName(name: string): string {
  const cleaned = name
    .normalize('NFKC')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : 'attachment';
}

function pickExtension(attachment: Attachment, sourcePath: string | undefined): string {
  const fromPath = sourcePath !== undefined ? path.extname(sourcePath).toLowerCase() : '';
  if (/^\.[a-z0-9]{1,10}$/.test(fromPath)) {
    return fromPath;
  }
  const contentType = attachment.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return EXTENSION_BY_CONTENT_TYPE[contentType] ?? '.bin';
}

function isActiveContent(extension: string, contentType: string): boolean {
  return ACTIVE_EXTENSIONS.has(extension) || ACTIVE_CONTENT_TYPE.test(contentType);
}

function isTextLike(attachment: Attachment): boolean {
  const contentType = attachment.contentType.toLowerCase();
  return (
    TEXT_TYPES.has(attachment.type) ||
    contentType.startsWith('text/') ||
    contentType.includes('json') ||
    contentType.includes('xml')
  );
}

function toHref(fromDir: string, target: string): string | undefined {
  const relative = path.relative(fromDir, target);
  if (relative.length === 0 || path.isAbsolute(relative)) {
    return undefined;
  }
  return relative.split(path.sep).map(encodeURIComponent).join('/');
}

function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function decodePreview(bytes: Uint8Array): string | undefined {
  if (bytes.includes(0)) {
    return undefined; // binary content
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

async function readHead(filePath: string, limit: number): Promise<Uint8Array> {
  const handle = await fs.open(filePath, 'r');
  try {
    const buffer = new Uint8Array(limit);
    const { bytesRead } = await handle.read(buffer, 0, limit, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Resolves the attachment directory from configuration and guarantees it stays inside `outputDir`.
 */
export function resolveAttachmentsDir(outputDir: string, config: AttachmentConfig): string {
  const target = path.resolve(outputDir, config.outputDir);
  if (path.isAbsolute(config.outputDir) || !isInside(outputDir, target)) {
    throw new ReportGenerationError(
      `attachments.outputDir "${config.outputDir}" must be a relative path inside the report directory.`,
    );
  }
  return target;
}

/**
 * Copies or writes attachment content into the report and records each attachment's availability.
 * Never throws for an individual attachment: problems are recorded as warnings and the attachment
 * is shown with an explanatory status.
 */
export async function processAttachments(
  input: ProcessAttachmentsInput,
): Promise<ProcessAttachmentsOutput> {
  const { outputDir, config, baseDir, bodies } = input;
  const attachmentsDir = resolveAttachmentsDir(outputDir, config);
  const assets: Record<string, ReportAssetInfo> = {};
  const warnings: ReportIssue[] = [];
  const usedNames = new Set<string>();
  const hrefBySource = new Map<string | Uint8Array, string>();
  let previewBudget = PREVIEW_BUDGET_BYTES;
  let attachmentsDirReady = false;

  const warn = (code: string, message: string, attachmentPath?: string): void => {
    warnings.push({
      severity: 'warning',
      code,
      message,
      ...(attachmentPath !== undefined ? { path: attachmentPath } : {}),
    });
  };

  if (config.mode === 'link') {
    warn(
      'ATTACHMENTS_LINKED',
      'attachments.mode is "link": attachments reference files outside the report, so the report is not portable.',
    );
  } else if (config.mode === 'inline') {
    warn(
      'ATTACHMENT_MODE_UNSUPPORTED',
      'attachments.mode "inline" is not supported yet; attachments were copied into the report.',
    );
  }

  /** Creates a new file with a unique name; `write` must fail with EEXIST if the file exists. */
  const createUnique = async (
    baseName: string,
    extension: string,
    write: (destination: string) => Promise<void>,
  ): Promise<string> => {
    if (!attachmentsDirReady) {
      await fs.mkdir(attachmentsDir, { recursive: true });
      attachmentsDirReady = true;
    }
    for (let counter = 1; counter < 10_000; counter += 1) {
      const fileName = `${baseName}${counter > 1 ? `-${String(counter)}` : ''}${extension}`;
      if (usedNames.has(fileName.toLowerCase())) {
        continue;
      }
      const destination = path.resolve(attachmentsDir, fileName);
      if (!isInside(attachmentsDir, destination)) {
        throw new ReportGenerationError(`Unsafe attachment file name "${fileName}".`);
      }
      usedNames.add(fileName.toLowerCase());
      try {
        await write(destination);
        return destination;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw error;
        }
      }
    }
    throw new ReportGenerationError(`Could not find a free file name for "${baseName}".`);
  };

  const processOne = async (
    attachment: Attachment,
    originalId: string,
    location: string,
  ): Promise<{ info: ReportAssetInfo; relativePath?: string }> => {
    if (!config.enabled) {
      return {
        info: {
          status: 'metadata-only',
          message: 'Attachment processing is disabled (attachments.enabled: false).',
        },
      };
    }
    const maxBytes = config.maxFileSizeBytes;
    const contentType = attachment.contentType;
    const body = bodies?.get(originalId);
    let sourcePath: string | undefined;
    /** The source as given (resolved against baseDir, not real-pathed): what link mode points at. */
    let linkTarget: string | undefined;
    let size: number;

    if (attachment.filePath !== undefined) {
      if (attachment.filePath.includes('\0')) {
        warn(
          'ATTACHMENT_INVALID_PATH',
          `Attachment "${attachment.name}" has an invalid path.`,
          location,
        );
        return { info: { status: 'failed', message: 'The attachment path is invalid.' } };
      }
      const resolved = path.resolve(baseDir, attachment.filePath);
      linkTarget = resolved;
      try {
        sourcePath = await fs.realpath(resolved);
        const stats = await fs.stat(sourcePath);
        if (!stats.isFile()) {
          warn('ATTACHMENT_NOT_A_FILE', `"${resolved}" is not a regular file.`, location);
          return {
            info: { status: 'failed', message: 'The attachment path is not a regular file.' },
          };
        }
        size = stats.size;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          warn(
            'ATTACHMENT_FILE_MISSING',
            `Attachment file "${resolved}" does not exist.`,
            location,
          );
          return {
            info: {
              status: 'missing',
              message: 'The file did not exist when the report was generated.',
            },
          };
        }
        warn(
          'ATTACHMENT_READ_FAILED',
          `Could not read "${resolved}": ${(error as Error).message}`,
          location,
        );
        return { info: { status: 'failed', message: 'The file could not be read.' } };
      }
    } else if (body !== undefined) {
      size = body.byteLength;
    } else {
      return {
        info: {
          status: 'metadata-only',
          message:
            'Only metadata was recorded for this attachment; no file or in-memory content was available.',
        },
      };
    }

    if (maxBytes !== undefined && size > maxBytes) {
      warn(
        'ATTACHMENT_TOO_LARGE',
        `Attachment "${attachment.name}" (${String(size)} bytes) exceeds maxFileSizeBytes (${String(maxBytes)}).`,
        location,
      );
      return {
        info: {
          status: 'too-large',
          message: `Not included: ${String(size)} bytes exceeds the ${String(maxBytes)}-byte limit.`,
        },
      };
    }

    const extension = pickExtension(attachment, sourcePath);
    const active = isActiveContent(extension, contentType);
    const sourceKey = sourcePath ?? body;
    let status: AttachmentAssetStatus = 'available';
    let href = sourceKey !== undefined ? hrefBySource.get(sourceKey) : undefined;

    try {
      if (href === undefined) {
        if (config.mode === 'link' && sourcePath !== undefined && !active) {
          // Both sides lexical, like the browser resolves the href from the report's own path.
          // Mixing in the real path breaks when the two name the same folder differently
          // (8.3 short names on Windows, symlinked ancestors such as macOS /var).
          href = toHref(outputDir, linkTarget ?? sourcePath);
          status = 'linked';
          if (href === undefined) {
            warn(
              'ATTACHMENT_LINK_UNAVAILABLE',
              `Attachment "${attachment.name}" is on a different drive than the report and cannot be linked by relative path. Use attachments.mode "copy" to include it.`,
              location,
            );
            return {
              info: {
                status: 'failed',
                message: 'The file is on a different drive and cannot be linked relatively.',
              },
            };
          }
        } else {
          const baseName = sanitizeBaseName(
            attachment.name.toLowerCase().endsWith(extension)
              ? attachment.name.slice(0, -extension.length)
              : attachment.name,
          );
          // Active content is stored as plain text so opening it never runs scripts.
          const finalExtension = active ? `${extension}.txt` : extension;
          const source = sourcePath;
          const destination = await createUnique(baseName, finalExtension, (target) =>
            source !== undefined
              ? fs.copyFile(source, target, fsConstants.COPYFILE_EXCL)
              : fs.writeFile(target, body ?? new Uint8Array(), { flag: 'wx' }),
          );
          href = toHref(outputDir, destination);
        }
        if (sourceKey !== undefined && href !== undefined) {
          hrefBySource.set(sourceKey, href);
        }
      } else if (config.mode === 'link' && sourcePath !== undefined && !active) {
        status = 'linked';
      }
    } catch (error) {
      warn(
        'ATTACHMENT_COPY_FAILED',
        `Could not copy attachment "${attachment.name}": ${(error as Error).message}`,
        location,
      );
      return {
        info: { status: 'failed', message: 'The file could not be copied into the report.' },
      };
    }

    let previewText: string | undefined;
    let previewTruncated = false;
    if ((isTextLike(attachment) || active) && previewBudget > 0) {
      try {
        const limit = Math.min(PREVIEW_LIMIT_BYTES, previewBudget);
        const head =
          sourcePath !== undefined
            ? await readHead(sourcePath, limit)
            : (body ?? new Uint8Array()).subarray(0, limit);
        previewText = decodePreview(head);
        previewTruncated = previewText !== undefined && size > head.byteLength;
        previewBudget -= head.byteLength;
      } catch {
        previewText = undefined;
      }
    }

    const relativePath = href !== undefined ? decodeURIComponent(href) : undefined;
    return {
      info: {
        status,
        ...(href !== undefined ? { href } : {}),
        ...(active
          ? { message: 'Stored as plain text so the browser cannot execute its content.' }
          : {}),
        ...(previewText !== undefined ? { previewText } : {}),
        ...(previewTruncated ? { previewTruncated: true } : {}),
      },
      ...(relativePath !== undefined ? { relativePath } : {}),
    };
  };

  const results: TestResult[] = [];
  for (const [resultIndex, result] of input.results.entries()) {
    const attempts: TestAttempt[] = [];
    for (const [attemptIndex, attempt] of result.attempts.entries()) {
      if (attempt.attachments === undefined) {
        attempts.push(attempt);
        continue;
      }
      const attachments: Attachment[] = [];
      for (const [attachmentIndex, attachment] of attempt.attachments.entries()) {
        const location = `results[${String(resultIndex)}].attempts[${String(attemptIndex)}].attachments[${String(attachmentIndex)}]`;
        let id = attachment.id;
        for (let suffix = 2; id in assets; suffix += 1) {
          id = `${attachment.id}~${String(suffix)}`;
        }
        const { info, relativePath } = await processOne(attachment, attachment.id, location);
        assets[id] = info;
        const { relativePath: sourceRelativePath, ...rest } = attachment;
        attachments.push({
          ...rest,
          id,
          ...(relativePath !== undefined ? { relativePath } : {}),
          metadata: {
            ...attachment.metadata,
            ...(sourceRelativePath !== undefined ? { sourceRelativePath } : {}),
          },
        });
      }
      attempts.push({ ...attempt, attachments });
    }
    results.push({ ...result, attempts });
  }

  return { results, assets, warnings };
}
