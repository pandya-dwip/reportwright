import fs from 'node:fs';
import type { TestResult as PwTestResult } from '@playwright/test/reporter';

import type { AttachmentConfig } from '../../../core/config/types.js';
import type { Attachment, AttachmentType } from '../../../core/models/attachment.js';
import type { PlaywrightCollectionDiagnostic } from '../types.js';
import { tryResolveRelativePath } from './path-utils.js';

type PwAttachment = PwTestResult['attachments'][number];

export interface MapAttachmentsResult {
  /** Mapped attachments, or `undefined` when attachment collection is disabled. */
  readonly attachments: readonly Attachment[] | undefined;
  /** Non-fatal diagnostics produced while inspecting attachment files or metadata. */
  readonly diagnostics: readonly PlaywrightCollectionDiagnostic[];
  /**
   * In-memory bodies of mapped attachments that have no file, keyed by `Attachment.id`.
   * Kept outside the domain model so report generation can write them as files.
   */
  readonly bodies: ReadonlyMap<string, Uint8Array>;
}

function inferAttachmentType(name: string, contentType: string): AttachmentType {
  const lowerName = name.toLowerCase();
  const lowerContentType = contentType.toLowerCase();

  if (lowerName.includes('trace') && lowerContentType.includes('zip')) {
    return 'trace';
  }
  if (lowerContentType.startsWith('image/')) {
    return 'screenshot';
  }
  if (lowerContentType.startsWith('video/')) {
    return 'video';
  }
  if (lowerContentType === 'application/json' || lowerContentType.endsWith('+json')) {
    return 'json';
  }
  if (lowerContentType.startsWith('text/')) {
    if (lowerName.includes('log') || lowerName.includes('stdout') || lowerName.includes('stderr')) {
      return 'log';
    }
    return 'text';
  }

  return 'custom';
}

function isAttachmentIncluded(type: AttachmentType, config: AttachmentConfig): boolean {
  if (type === 'screenshot') {
    return config.includeScreenshots;
  }
  if (type === 'video') {
    return config.includeVideos;
  }
  if (type === 'trace') {
    return config.includeTraces;
  }
  return true;
}

/**
 * Maps Playwright result attachments into reference-based ReportWright `Attachment` records
 * while respecting `AttachmentConfig` and avoiding embedding large binary `Buffer` payloads.
 */
export function mapPlaywrightAttachments(
  pwAttachments: readonly PwAttachment[],
  idPrefix: string,
  config: AttachmentConfig,
  rootDir?: string,
): MapAttachmentsResult {
  if (!config.enabled) {
    return { attachments: undefined, diagnostics: [], bodies: new Map() };
  }

  const mapped: Attachment[] = [];
  const diagnostics: PlaywrightCollectionDiagnostic[] = [];
  const bodies = new Map<string, Uint8Array>();

  for (let index = 0; index < pwAttachments.length; index += 1) {
    const raw: unknown = pwAttachments[index];
    if (typeof raw !== 'object' || raw === null) {
      diagnostics.push({
        code: 'ATTACHMENT_INVALID_ENTRY',
        message: `Skipped non-object attachment at index ${String(index)}.`,
        timestamp: new Date().toISOString(),
        context: { idPrefix, index },
      });
      continue;
    }

    const attachment = raw as Partial<PwAttachment>;
    const rawName = typeof attachment.name === 'string' ? attachment.name.trim() : '';
    const rawContentType =
      typeof attachment.contentType === 'string' ? attachment.contentType.trim() : '';
    const hasValidName = rawName.length > 0;
    const hasValidContentType = rawContentType.length > 0;

    if (!hasValidName || !hasValidContentType) {
      diagnostics.push({
        code: 'ATTACHMENT_INVALID_METADATA',
        message: `Attachment at index ${String(index)} had missing or empty name/contentType; normalized with fallback values.`,
        timestamp: new Date().toISOString(),
        context: { idPrefix, index, name: attachment.name, contentType: attachment.contentType },
      });
    }

    const name = hasValidName ? rawName : `attachment-${String(index + 1)}`;
    const contentType = hasValidContentType ? rawContentType : 'application/octet-stream';
    const type = inferAttachmentType(name, contentType);

    if (!isAttachmentIncluded(type, config)) {
      continue;
    }

    const filePath =
      typeof attachment.path === 'string' && attachment.path.trim().length > 0
        ? attachment.path
        : undefined;
    const relativePath = tryResolveRelativePath(filePath, rootDir);

    let sizeBytes: number | undefined;
    let missingFile = false;
    let source: 'file' | 'buffer' | 'unknown' = 'unknown';

    if (filePath !== undefined) {
      source = 'file';
      try {
        const stats = fs.statSync(filePath);
        sizeBytes = stats.size;
      } catch {
        missingFile = true;
        diagnostics.push({
          code: 'ATTACHMENT_FILE_MISSING',
          message: `Attachment file "${filePath}" does not exist or could not be stat'd.`,
          timestamp: new Date().toISOString(),
          context: { idPrefix, name, filePath },
        });
      }
    } else if (Buffer.isBuffer(attachment.body)) {
      source = 'buffer';
      sizeBytes = attachment.body.byteLength;
    } else {
      diagnostics.push({
        code: 'ATTACHMENT_NO_SOURCE',
        message: `Attachment "${name}" had neither a file path nor an in-memory body buffer.`,
        timestamp: new Date().toISOString(),
        context: { idPrefix, name, contentType },
      });
    }

    const exceedsMaxFileSize =
      config.maxFileSizeBytes !== undefined &&
      sizeBytes !== undefined &&
      sizeBytes > config.maxFileSizeBytes;

    if (exceedsMaxFileSize) {
      diagnostics.push({
        code: 'ATTACHMENT_EXCEEDS_MAX_SIZE',
        message: `Attachment "${name}" (${String(sizeBytes)} bytes) exceeds maxFileSizeBytes (${String(config.maxFileSizeBytes)} bytes).`,
        timestamp: new Date().toISOString(),
        context: {
          idPrefix,
          name,
          sizeBytes,
          maxFileSizeBytes: config.maxFileSizeBytes,
        },
      });
    }

    const id = `${idPrefix}-att-${String(index + 1)}`;
    if (source === 'buffer' && Buffer.isBuffer(attachment.body) && !exceedsMaxFileSize) {
      bodies.set(id, attachment.body);
    }

    mapped.push({
      id,
      name,
      type,
      contentType,
      ...(filePath !== undefined ? { filePath } : {}),
      ...(relativePath !== undefined ? { relativePath } : {}),
      ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      metadata: {
        source,
        ...(source === 'buffer' ? { materialized: false } : {}),
        ...(missingFile ? { missingFile: true } : {}),
        ...(exceedsMaxFileSize ? { exceedsMaxFileSize: true } : {}),
      },
    });
  }

  return { attachments: mapped, diagnostics, bodies };
}
