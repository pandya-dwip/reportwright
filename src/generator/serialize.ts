import { isCompatibleSchemaVersion } from '../core/schema/version.js';
import {
  REPORT_DOCUMENT_FORMAT,
  ReportValidationError,
  type ReportDocument,
  type ReportIssue,
} from './types.js';
import { validateReportDataset } from './validate.js';

/** JSON-compatible value. */
export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** Output of `toJsonCompatible()`. */
export interface JsonConversion {
  readonly value: JsonValue | undefined;
  readonly issues: readonly ReportIssue[];
}

/**
 * Deep-copies `input` into plain JSON-compatible data without modifying it.
 *
 * - `undefined` object properties are omitted (never serialized as `null`).
 * - `Date` values become ISO strings.
 * - Non-finite numbers become `null`, `bigint` becomes a string.
 * - Functions, symbols, binary buffers, `Map`/`Set`, and circular references are dropped.
 * Every lossy conversion is reported as a warning.
 */
export function toJsonCompatible(input: unknown, rootPath = '$'): JsonConversion {
  const issues: ReportIssue[] = [];
  const ancestors = new Set<object>();

  const warn = (path: string, message: string): void => {
    issues.push({ severity: 'warning', code: 'UNSERIALIZABLE_VALUE', message, path });
  };

  const convert = (value: unknown, path: string): JsonValue | undefined => {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'number') {
      if (Number.isFinite(value)) {
        return value;
      }
      warn(path, `Non-finite number (${String(value)}) replaced with null.`);
      return null;
    }
    if (typeof value === 'bigint') {
      warn(path, 'BigInt converted to string.');
      return value.toString();
    }
    if (value === undefined) {
      return undefined;
    }
    if (typeof value === 'function' || typeof value === 'symbol') {
      warn(path, `Unsupported ${typeof value} value omitted.`);
      return undefined;
    }
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : value.toISOString();
    }
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
      warn(path, 'Binary data omitted; attachments are stored as files.');
      return undefined;
    }
    if (value instanceof Map || value instanceof Set) {
      warn(path, `${value instanceof Map ? 'Map' : 'Set'} omitted.`);
      return undefined;
    }
    // Remaining values are objects (arrays or records).
    const object = value;
    if (ancestors.has(object)) {
      warn(path, 'Circular reference omitted.');
      return undefined;
    }
    ancestors.add(object);
    try {
      if (Array.isArray(object)) {
        return object.map((item: unknown, index) => {
          const converted = convert(item, `${path}[${String(index)}]`);
          return converted === undefined ? null : converted;
        });
      }
      const output: Record<string, JsonValue> = {};
      for (const [key, item] of Object.entries(object)) {
        const converted = convert(item, `${path}.${key}`);
        if (converted !== undefined) {
          output[key] = converted;
        }
      }
      return output;
    } finally {
      ancestors.delete(object);
    }
  };

  return { value: convert(input, rootPath), issues };
}

/**
 * Escapes serialized JSON so it can be placed inside an HTML `<script type="application/json">`
 * element: `<`, `>`, `&`, U+2028 and U+2029 are written as `\uXXXX` escapes, so the data can
 * never close the element, open a comment, or break a JavaScript parser.
 */
export function escapeJsonForHtml(json: string): string {
  return json
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** Serializes a report document to compact JSON. */
export function serializeReportDocument(document: ReportDocument): string {
  return JSON.stringify(document);
}

/**
 * Parses `report.json` content back into a `ReportDocument`.
 * Rejects malformed JSON, unknown formats, incompatible schema versions, and datasets with
 * validation errors before any of the data is returned.
 */
export function parseReportDocument(json: string): ReportDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new ReportValidationError(
      `Report data is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      [],
    );
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new ReportValidationError('Report data must be a JSON object.', []);
  }
  const candidate = parsed as Partial<Record<keyof ReportDocument, unknown>>;
  if (candidate.format !== REPORT_DOCUMENT_FORMAT) {
    throw new ReportValidationError('Not a ReportWright report document.', []);
  }
  if (!isCompatibleSchemaVersion(candidate.schemaVersion)) {
    throw new ReportValidationError(
      `Unsupported report schema version "${String(candidate.schemaVersion)}".`,
      [],
    );
  }
  const validation = validateReportDataset(candidate.dataset);
  if (!validation.valid) {
    throw new ReportValidationError('Report dataset is invalid.', validation.errors);
  }
  for (const key of ['assets', 'summary', 'settings', 'generator'] as const) {
    if (typeof candidate[key] !== 'object' || candidate[key] === null) {
      throw new ReportValidationError(`Report document is missing "${key}".`, []);
    }
  }
  if (!Array.isArray(candidate.failureGroups) || !Array.isArray(candidate.warnings)) {
    throw new ReportValidationError('Report document is missing failure groups or warnings.', []);
  }
  return parsed as ReportDocument;
}
