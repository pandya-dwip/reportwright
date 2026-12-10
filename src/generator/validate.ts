import {
  isCompatibleSchemaVersion,
  CURRENT_REPORT_SCHEMA_VERSION,
} from '../core/schema/version.js';
import type { ReportIssue, ReportValidationResult } from './types.js';

const TEST_STATUSES = new Set([
  'passed',
  'failed',
  'skipped',
  'timedOut',
  'interrupted',
  'expectedFailure',
  'unknown',
]);

type Rec = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isTimestamp(value: unknown): boolean {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function isDuration(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

class IssueCollector {
  readonly errors: ReportIssue[] = [];
  readonly warnings: ReportIssue[] = [];

  error(code: string, message: string, path?: string): void {
    this.errors.push({ severity: 'error', code, message, ...(path !== undefined ? { path } : {}) });
  }

  warn(code: string, message: string, path?: string): void {
    this.warnings.push({
      severity: 'warning',
      code,
      message,
      ...(path !== undefined ? { path } : {}),
    });
  }
}

/**
 * Indexes `items` by `id`, reporting entries without an id (error) and duplicate ids (error).
 * The first entry with a given id wins.
 */
function indexById(
  items: readonly unknown[],
  collection: string,
  issues: IssueCollector,
): Map<string, Rec> {
  const byId = new Map<string, Rec>();
  items.forEach((item, index) => {
    const path = `${collection}[${String(index)}]`;
    if (!isRecord(item)) {
      issues.error('INVALID_ENTITY', `Expected an object in ${collection}.`, path);
      return;
    }
    if (!isNonEmptyString(item.id)) {
      issues.error('MISSING_ID', `Entry in ${collection} has no id.`, `${path}.id`);
      return;
    }
    if (byId.has(item.id)) {
      issues.error('DUPLICATE_ID', `Duplicate id "${item.id}" in ${collection}.`, `${path}.id`);
      return;
    }
    byId.set(item.id, item);
  });
  return byId;
}

function warnDuplicateRefs(refs: readonly unknown[], path: string, issues: IssueCollector): void {
  const seen = new Set<unknown>();
  for (const ref of refs) {
    if (seen.has(ref)) {
      issues.warn(
        'DUPLICATE_REFERENCE',
        `Duplicate reference "${String(ref)}" (later duplicates are ignored).`,
        path,
      );
    }
    seen.add(ref);
  }
}

function validateMetadata(dataset: Rec, issues: IssueCollector): void {
  const metadata = dataset.metadata;
  if (!isRecord(metadata)) {
    issues.error('MISSING_METADATA', 'Report metadata is missing.', 'metadata');
    return;
  }
  for (const field of ['reportId', 'reportTitle', 'projectName', 'packageVersion']) {
    if (!isNonEmptyString(metadata[field])) {
      issues.error('INVALID_METADATA', `Expected a non-empty string.`, `metadata.${field}`);
    }
  }
  if (!isTimestamp(metadata.generatedAt)) {
    issues.warn('INVALID_TIMESTAMP', 'Invalid generation timestamp.', 'metadata.generatedAt');
  }
  if (!isCompatibleSchemaVersion(metadata.schemaVersion)) {
    issues.error(
      'UNSUPPORTED_SCHEMA_VERSION',
      `Schema version "${String(metadata.schemaVersion)}" is not compatible with ${CURRENT_REPORT_SCHEMA_VERSION}.`,
      'metadata.schemaVersion',
    );
  }
  if (!Array.isArray(metadata.executionIds)) {
    issues.error('INVALID_METADATA', 'Expected an array.', 'metadata.executionIds');
  }
}

function validateSuites(
  suites: Map<string, Rec>,
  testCases: Map<string, Rec>,
  issues: IssueCollector,
): void {
  for (const [id, suite] of suites) {
    const path = `suites[id=${id}]`;
    if (!isNonEmptyString(suite.title)) {
      issues.warn('MISSING_TITLE', 'Suite has no title.', `${path}.title`);
    }
    const parentId = suite.parentSuiteId;
    if (parentId !== undefined) {
      const parent = typeof parentId === 'string' ? suites.get(parentId) : undefined;
      if (parent === undefined) {
        issues.error(
          'SUITE_UNKNOWN_PARENT',
          `Unknown parent suite ${JSON.stringify(parentId)}.`,
          path,
        );
      } else if (!asArray(parent.childSuiteIds).includes(id)) {
        issues.error(
          'SUITE_PARENT_MISMATCH',
          `Parent suite ${JSON.stringify(parentId)} does not list this suite as a child.`,
          path,
        );
      }
    }
    const childIds = asArray(suite.childSuiteIds);
    warnDuplicateRefs(childIds, `${path}.childSuiteIds`, issues);
    for (const childId of childIds) {
      const child = typeof childId === 'string' ? suites.get(childId) : undefined;
      if (child === undefined) {
        issues.error('SUITE_UNKNOWN_CHILD', `Unknown child suite "${String(childId)}".`, path);
      } else if (child.parentSuiteId !== id) {
        issues.error(
          'SUITE_PARENT_MISMATCH',
          `Child suite "${String(childId)}" names a different parent.`,
          path,
        );
      }
    }
    const testCaseIds = asArray(suite.testCaseIds);
    warnDuplicateRefs(testCaseIds, `${path}.testCaseIds`, issues);
    for (const testCaseId of testCaseIds) {
      if (typeof testCaseId !== 'string' || !testCases.has(testCaseId)) {
        issues.error('SUITE_UNKNOWN_TEST_CASE', `Unknown test case "${String(testCaseId)}".`, path);
      }
    }
    // Detect cycles in the parent chain.
    const visited = new Set<string>([id]);
    let cursor = suite.parentSuiteId;
    while (typeof cursor === 'string') {
      if (visited.has(cursor)) {
        issues.error('SUITE_CYCLE', 'Suite hierarchy contains a cycle.', path);
        break;
      }
      visited.add(cursor);
      cursor = suites.get(cursor)?.parentSuiteId;
    }
  }
}

function validateAttempts(
  result: Rec,
  path: string,
  attachmentIds: Set<string>,
  issues: IssueCollector,
): void {
  if (!Array.isArray(result.attempts)) {
    issues.error('INVALID_ATTEMPTS', 'Expected an array of attempts.', `${path}.attempts`);
    return;
  }
  const attempts: readonly unknown[] = result.attempts;
  const numbers = new Set<number>();
  let previous = 0;
  attempts.forEach((attempt, index) => {
    const attemptPath = `${path}.attempts[${String(index)}]`;
    if (!isRecord(attempt)) {
      issues.error('INVALID_ENTITY', 'Expected an attempt object.', attemptPath);
      return;
    }
    const number = attempt.attemptNumber;
    if (typeof number !== 'number' || !Number.isInteger(number) || number < 1) {
      issues.error('INVALID_ATTEMPT_NUMBER', 'Expected a 1-based integer.', attemptPath);
    } else {
      if (numbers.has(number)) {
        issues.error(
          'DUPLICATE_ATTEMPT',
          `Duplicate attempt number ${String(number)}.`,
          attemptPath,
        );
      } else if (number < previous) {
        issues.warn('UNORDERED_ATTEMPTS', 'Attempts are not in ascending order.', attemptPath);
      }
      numbers.add(number);
      previous = number;
    }
    if (typeof attempt.status !== 'string' || !TEST_STATUSES.has(attempt.status)) {
      issues.error('INVALID_STATUS', `Invalid status "${String(attempt.status)}".`, attemptPath);
    }
    if (!isTimestamp(attempt.startedAt)) {
      issues.warn('INVALID_TIMESTAMP', 'Invalid start timestamp.', `${attemptPath}.startedAt`);
    }
    if (!isDuration(attempt.durationMs)) {
      issues.warn('INVALID_DURATION', 'Invalid duration.', `${attemptPath}.durationMs`);
    }
    asArray(attempt.attachments).forEach((attachment, attachmentIndex) => {
      const attachmentPath = `${attemptPath}.attachments[${String(attachmentIndex)}]`;
      if (!isRecord(attachment) || !isNonEmptyString(attachment.id)) {
        issues.error('MISSING_ID', 'Attachment has no id.', attachmentPath);
        return;
      }
      if (attachmentIds.has(attachment.id)) {
        issues.warn(
          'DUPLICATE_ATTACHMENT_ID',
          `Duplicate attachment id "${attachment.id}" (renamed in the report).`,
          attachmentPath,
        );
      }
      attachmentIds.add(attachment.id);
      if (!isNonEmptyString(attachment.name) || !isNonEmptyString(attachment.contentType)) {
        issues.warn(
          'INVALID_ATTACHMENT',
          'Attachment is missing a name or content type.',
          attachmentPath,
        );
      }
    });
  });
  if (typeof result.retryCount === 'number' && result.retryCount !== attempts.length - 1) {
    issues.warn(
      'RETRY_COUNT_MISMATCH',
      `retryCount ${String(result.retryCount)} does not match ${String(attempts.length)} attempt(s).`,
      `${path}.retryCount`,
    );
  }
}

/**
 * Validates a report dataset's structure and referential integrity without modifying it.
 * Accepts `unknown` so it can guard data read from `report.json` as well as in-memory datasets.
 *
 * Errors (block generation): missing/duplicate ids, unknown references, invalid statuses,
 * inconsistent suite hierarchy, incompatible schema version.
 * Warnings (recorded in the report): duplicate references, invalid optional timestamps/durations,
 * retry count mismatches, duplicate attachment ids, missing descriptive fields.
 */
export function validateReportDataset(dataset: unknown): ReportValidationResult {
  const issues = new IssueCollector();
  if (!isRecord(dataset)) {
    issues.error('INVALID_DATASET', 'Expected a report dataset object.');
    return { valid: false, errors: issues.errors, warnings: issues.warnings };
  }

  validateMetadata(dataset, issues);

  for (const collection of ['executions', 'testCases', 'suites', 'results']) {
    if (!Array.isArray(dataset[collection])) {
      issues.error('INVALID_COLLECTION', `Expected an array.`, collection);
    }
  }

  if (dataset.discovery !== undefined) {
    const discovery = dataset.discovery;
    if (
      !isRecord(discovery) ||
      !isRecord(discovery.summary) ||
      !Array.isArray(discovery.diagnostics) ||
      !Array.isArray(discovery.adapters)
    ) {
      issues.error(
        'INVALID_DISCOVERY',
        'Expected a discovery run with summary, adapters, and diagnostics.',
        'discovery',
      );
    }
  }

  const executions = indexById(asArray(dataset.executions), 'executions', issues);
  const testCases = indexById(asArray(dataset.testCases), 'testCases', issues);
  const suites = indexById(asArray(dataset.suites), 'suites', issues);
  const results = indexById(asArray(dataset.results), 'results', issues);

  if (isRecord(dataset.metadata)) {
    for (const executionId of asArray(dataset.metadata.executionIds)) {
      if (typeof executionId !== 'string' || !executions.has(executionId)) {
        issues.error(
          'UNKNOWN_EXECUTION',
          `Unknown execution "${String(executionId)}".`,
          'metadata.executionIds',
        );
      }
    }
  }

  const listedResultIds = new Set<unknown>();
  for (const [id, execution] of executions) {
    const path = `executions[id=${id}]`;
    if (!isTimestamp(execution.startedAt)) {
      issues.error('INVALID_TIMESTAMP', 'Invalid start timestamp.', `${path}.startedAt`);
    }
    if (execution.durationMs !== undefined && !isDuration(execution.durationMs)) {
      issues.warn('INVALID_DURATION', 'Invalid duration.', `${path}.durationMs`);
    }
    if (!isRecord(execution.framework) || !isNonEmptyString(execution.framework.id)) {
      issues.error('INVALID_FRAMEWORK', 'Execution has no framework id.', `${path}.framework`);
    }
    const resultIds = asArray(execution.resultIds);
    warnDuplicateRefs(resultIds, `${path}.resultIds`, issues);
    for (const resultId of resultIds) {
      listedResultIds.add(resultId);
      if (typeof resultId !== 'string' || !results.has(resultId)) {
        issues.error(
          'UNKNOWN_RESULT',
          `Unknown result "${String(resultId)}".`,
          `${path}.resultIds`,
        );
      }
    }
  }

  for (const [id, testCase] of testCases) {
    const path = `testCases[id=${id}]`;
    if (!isNonEmptyString(testCase.title)) {
      issues.error('MISSING_TITLE', 'Test case has no title.', `${path}.title`);
    }
    if (typeof testCase.suiteId === 'string' && !suites.has(testCase.suiteId)) {
      issues.warn('UNKNOWN_SUITE', `Unknown suite "${testCase.suiteId}".`, `${path}.suiteId`);
    }
  }

  validateSuites(suites, testCases, issues);

  const attachmentIds = new Set<string>();
  for (const [id, result] of results) {
    const path = `results[id=${id}]`;
    if (typeof result.testCaseId !== 'string' || !testCases.has(result.testCaseId)) {
      issues.error(
        'RESULT_UNKNOWN_TEST_CASE',
        `Unknown test case "${String(result.testCaseId)}".`,
        `${path}.testCaseId`,
      );
    }
    if (typeof result.executionId !== 'string' || !executions.has(result.executionId)) {
      issues.error(
        'RESULT_UNKNOWN_EXECUTION',
        `Unknown execution "${String(result.executionId)}".`,
        `${path}.executionId`,
      );
    } else if (!listedResultIds.has(id)) {
      issues.warn('RESULT_NOT_LISTED', 'Result is not listed in its execution.', path);
    }
    if (typeof result.status !== 'string' || !TEST_STATUSES.has(result.status)) {
      issues.error(
        'INVALID_STATUS',
        `Invalid status "${String(result.status)}".`,
        `${path}.status`,
      );
    }
    if (!isTimestamp(result.startedAt)) {
      issues.warn('INVALID_TIMESTAMP', 'Invalid start timestamp.', `${path}.startedAt`);
    }
    if (!isDuration(result.durationMs)) {
      issues.warn('INVALID_DURATION', 'Invalid duration.', `${path}.durationMs`);
    }
    validateAttempts(result, path, attachmentIds, issues);
  }

  return { valid: issues.errors.length === 0, errors: issues.errors, warnings: issues.warnings };
}
