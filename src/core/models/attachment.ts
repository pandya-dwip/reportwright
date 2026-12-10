import type { ExtensibleMetadata } from './common.js';

/**
 * Normalized categories for evidence produced during test execution.
 * Extensible for custom framework-specific attachment kinds.
 */
export type AttachmentType =
  | 'screenshot'
  | 'video'
  | 'trace'
  | 'log'
  | 'text'
  | 'json'
  | 'api-request'
  | 'api-response'
  | 'custom'
  | (string & {});

/**
 * Represents an attachment reference produced during a test attempt or result.
 * Binary file contents are never embedded directly; files are referenced by path.
 */
export interface Attachment {
  /** Unique identifier for this attachment. */
  readonly id: string;
  /** Display name or label of the attachment. */
  readonly name: string;
  /** Normalized attachment category. */
  readonly type: AttachmentType;
  /** MIME/content type (e.g., `"image/png"`, `"video/webm"`, `"application/zip"`). */
  readonly contentType: string;
  /**
   * Absolute or canonical source path to the attachment file.
   * Optional when only a report-relative path is available.
   */
  readonly filePath?: string;
  /**
   * Relative path to the attachment (e.g., relative to report output or workspace root).
   * Optional when the attachment has not yet been copied into a report directory.
   */
  readonly relativePath?: string;
  /** Optional human-readable description or context for this attachment. */
  readonly description?: string;
  /**
   * File size in bytes.
   * Optional when file size was not measured or the referenced file is missing.
   */
  readonly sizeBytes?: number;
  /**
   * Optional extensible metadata (e.g., viewport dimensions, HTTP status code, step ID).
   * Omitted when no extra attachment metadata was captured.
   */
  readonly metadata?: ExtensibleMetadata;
}
