import { createHash } from 'node:crypto';

import type { ReportWrightConfig } from '../../core/config/types.js';
import { normalizeRelativePath } from '../../core/identity/normalize-path.js';
import { createStableTestCaseId } from '../../core/identity/stable-id.js';
import type { Attachment } from '../../core/models/attachment.js';
import type { ErrorInfo } from '../../core/models/common.js';
import type {
  CollectionDiagnostic,
  GlobalExecutionError,
} from '../../core/models/report-dataset.js';
import type { TestAttempt } from '../../core/models/test-attempt.js';
import type { TestCase } from '../../core/models/test-case.js';
import type { TestExecution } from '../../core/models/test-execution.js';
import type { TestResult } from '../../core/models/test-result.js';
import type { TestSuite } from '../../core/models/test-suite.js';
import { normalizeStatus } from '../../core/normalization/status.js';
import { normalizeTimestamp } from '../../core/normalization/timestamp.js';
import { parseXml, type XmlElement } from './xml.js';

export interface ConvertPytestJUnitOptions {
  readonly config: ReportWrightConfig;
  readonly executionId: string;
  /** Used when the XML carries no `timestamp`. */
  readonly fallbackTimestamp: string;
  /** Whether a pytest-rootdir-relative path is a file; used to split xunit2 `classname`s. */
  readonly isFile?: (relativeFilePath: string) => boolean;
}

export interface PytestExecutionData {
  readonly execution: TestExecution;
  readonly testCases: TestCase[];
  readonly suites: TestSuite[];
  readonly results: TestResult[];
  readonly globalErrors: GlobalExecutionError[];
  readonly diagnostics: CollectionDiagnostic[];
  /** Captured output (`system-out` / `system-err`) keyed by attachment ID. */
  readonly attachmentBodies: Map<string, Uint8Array>;
}

interface Identity {
  readonly relativeFilePath: string;
  readonly classes: readonly string[];
  readonly inferred: boolean;
}

interface Annotation {
  readonly type: string;
  readonly description?: string;
}

/** pytest writes ANSI colour codes as literal `#x1B[...m` because XML 1.0 forbids ESC. */
const ANSI = new RegExp(`(?:${String.fromCharCode(27)}|#x1B)\\[[0-9;]*m`, 'g');
const CAPTURE_HEADER = /^-{3,} Captured [^\n]*?-{3,}$/gm;
/** Last traceback line: `tests/test_x.py:12: AssertionError`. */
const TRACEBACK_LOCATION = /^(.+?):(\d+): (\w[\w.]*)\s*$/;

function clean(value: string | undefined): string | undefined {
  const text = value?.replace(ANSI, '').replace(/\r\n/g, '\n');
  return text === undefined || text.trim() === '' ? undefined : text;
}

function seconds(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 1000) : 0;
}

function suiteId(relativeFilePath: string, titlePath: readonly string[]): string {
  const payload = JSON.stringify(['pytest-junit', relativeFilePath, titlePath]);
  return `suite_${createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 20)}`;
}

function allTestCases(
  element: XmlElement,
  suiteName: string | undefined,
  out: [XmlElement, string | undefined][],
): void {
  for (const child of element.children) {
    if (child.name === 'testcase') {
      out.push([child, suiteName]);
    } else if (child.name === 'testsuite') {
      allTestCases(child, child.attributes.name ?? suiteName, out);
    }
  }
}

function errorFrom(element: XmlElement, kind: 'failure' | 'error'): ErrorInfo {
  const message = clean(element.attributes.message);
  const stack = clean(element.text);
  const lastLine = stack?.trimEnd().split('\n').at(-1) ?? '';
  const match = TRACEBACK_LOCATION.exec(lastLine);
  let location: ErrorInfo['location'];
  if (match !== null) {
    try {
      location = { filePath: normalizeRelativePath(match[1] ?? ''), line: Number(match[2]) };
    } catch {
      location = undefined; // absolute or outside the root: keep it in the stack only
    }
  }
  const name = element.attributes.type ?? match?.[3];
  return {
    message: message ?? stack?.split('\n')[0] ?? (kind === 'error' ? 'Error' : 'Failure'),
    ...(name !== undefined ? { name } : {}),
    ...(stack !== undefined ? { stack } : {}),
    ...(location !== undefined ? { location } : {}),
  };
}

/**
 * Converts pytest's JUnit XML (`--junitxml`) into ReportWright execution entities. Only what the
 * XML records is used: no per-test timestamps, browsers, or steps are invented.
 */
export function convertPytestJUnit(
  xml: string,
  options: ConvertPytestJUnitOptions,
): PytestExecutionData {
  const { config, executionId } = options;
  const diagnostics: CollectionDiagnostic[] = [];
  const now = new Date().toISOString();
  const diagnose = (code: string, message: string, context?: Record<string, unknown>): void => {
    diagnostics.push({
      code,
      message,
      timestamp: now,
      ...(context !== undefined ? { context } : {}),
    });
  };

  const parsed = parseXml(xml);
  const root = parsed.root;
  if (parsed.error !== undefined) {
    diagnose(
      parsed.error.message.startsWith('The document ended')
        ? 'JUNIT_INCOMPLETE'
        : 'JUNIT_MALFORMED_XML',
      `JUnit XML is ${parsed.error.message.startsWith('The document ended') ? 'incomplete' : 'malformed'} (line ${String(parsed.error.line)}): ${parsed.error.message} Only test cases read completely before this point were imported.`,
      { line: parsed.error.line },
    );
  }

  const entries: [XmlElement, string | undefined][] = [];
  const suiteElements: XmlElement[] = [];
  if (root !== undefined) {
    if (root.name === 'testsuite') {
      suiteElements.push(root);
      allTestCases(root, root.attributes.name, entries);
    } else if (root.name === 'testsuites') {
      suiteElements.push(...root.children.filter((child) => child.name === 'testsuite'));
      allTestCases(root, root.attributes.name, entries);
    } else {
      diagnose(
        'JUNIT_UNKNOWN_FORMAT',
        `Expected a <testsuites> or <testsuite> root element, found <${root.name}>.`,
      );
    }
  }

  // Run start and duration come from the <testsuite> elements.
  const stamps = suiteElements
    .map((suite) => suite.attributes.timestamp)
    .flatMap((stamp) => {
      try {
        return stamp !== undefined ? [normalizeTimestamp(stamp)] : [];
      } catch {
        return [];
      }
    })
    .sort();
  if (stamps.length === 0 && suiteElements.length > 0) {
    diagnose(
      'JUNIT_NO_TIMESTAMP',
      'The JUnit XML has no valid timestamp; the report file time was used as the run time.',
    );
  }
  const startedAt = stamps[0] ?? options.fallbackTimestamp;
  const hostnames = [...new Set(suiteElements.flatMap((suite) => suite.attributes.hostname ?? []))];
  const suiteProperties = suiteElements.flatMap((suite) => properties(suite));

  // Identity from classname/name (+ file in xunit1).
  // Memoized: the same candidate paths repeat for every testcase in a module.
  const fileChecks = new Map<string, boolean>();
  const isFile = (candidate: string): boolean => {
    let known = fileChecks.get(candidate);
    if (known === undefined) {
      known = options.isFile?.(candidate) ?? false;
      fileChecks.set(candidate, known);
    }
    return known;
  };
  const inferredClassnames = new Set<string>();
  const resolveIdentity = (classname: string, file: string | undefined): Identity | undefined => {
    const segments = classname.split('.').filter((segment) => segment !== '');
    if (file !== undefined) {
      const relativeFilePath = normalizeRelativePath(file);
      const dotted = relativeFilePath.replace(/\.py$/, '').replaceAll('/', '.');
      const classes = classname.startsWith(`${dotted}.`)
        ? classname.slice(dotted.length + 1).split('.')
        : classname === dotted
          ? []
          : undefined;
      if (classes !== undefined) {
        return { relativeFilePath, classes, inferred: false };
      }
    }
    for (let split = segments.length; split > 0; split -= 1) {
      const candidate = `${segments.slice(0, split).join('/')}.py`;
      if (isFile(candidate)) {
        return { relativeFilePath: candidate, classes: segments.slice(split), inferred: false };
      }
    }
    // pytest's default `python_classes = Test*`: trailing Test* segments are classes.
    let split = segments.length;
    while (split > 1 && (segments[split - 1] ?? '').startsWith('Test')) {
      split -= 1;
    }
    if (split === 0) {
      return undefined;
    }
    inferredClassnames.add(classname);
    return {
      relativeFilePath: `${segments.slice(0, split).join('/')}.py`,
      classes: segments.slice(split),
      inferred: true,
    };
  };

  const testCases: TestCase[] = [];
  const suites = new Map<string, TestSuite & { childSuiteIds: string[]; testCaseIds: string[] }>();
  const globalErrors: GlobalExecutionError[] = [];
  const attachmentBodies = new Map<string, Uint8Array>();
  const byId = new Map<string, { testCase: TestCase; attempts: TestAttempt[]; resultId: string }>();
  let rerunsWithoutDetails = 0;

  const ensureSuites = (relativeFilePath: string, classes: readonly string[]): string => {
    let parentId: string | undefined;
    for (let depth = 0; depth <= classes.length; depth += 1) {
      const titlePath = classes.slice(0, depth);
      const id = suiteId(relativeFilePath, titlePath);
      if (!suites.has(id)) {
        suites.set(id, {
          id,
          title: depth === 0 ? relativeFilePath : (titlePath.at(-1) ?? ''),
          ...(depth > 0 ? { fullTitle: titlePath.join(' > ') } : {}),
          ...(parentId !== undefined ? { parentSuiteId: parentId } : {}),
          childSuiteIds: [],
          testCaseIds: [],
          relativeFilePath,
          framework: 'pytest',
          language: 'python',
          metadata: { kind: depth === 0 ? 'file' : 'suite' },
        });
        if (parentId !== undefined) {
          suites.get(parentId)?.childSuiteIds.push(id);
        }
      }
      parentId = id;
    }
    return parentId ?? '';
  };

  for (const [element, suiteName] of entries) {
    if (!element.closed) {
      continue; // cut off by a truncated or broken document
    }
    const { classname = '', name, file, line, time } = element.attributes;
    const failure = element.children.find((child) => child.name === 'failure');
    const error = element.children.find((child) => child.name === 'error');
    const skipped = element.children.find((child) => child.name === 'skipped');

    if (name === undefined || name === '') {
      diagnose(
        'JUNIT_INVALID_TESTCASE',
        `A <testcase> on line ${String(element.line)} has no name and was skipped.`,
      );
      continue;
    }
    // Collection errors have no classname; the name is the module that failed to import.
    const outcomeElement = error ?? failure;
    if (classname === '' && outcomeElement !== undefined) {
      const info = errorFrom(outcomeElement, error !== undefined ? 'error' : 'failure');
      globalErrors.push({
        error: { ...info, message: `Collection error in ${name}: ${info.message}` },
        timestamp: startedAt,
      });
      diagnose(
        'PYTEST_COLLECTION_ERROR',
        `pytest could not collect "${name}"; its tests did not run.`,
        { name },
      );
      continue;
    }

    let identity: Identity | undefined;
    try {
      identity = resolveIdentity(classname, file);
    } catch {
      identity = undefined;
    }
    if (identity === undefined) {
      diagnose(
        'JUNIT_UNRESOLVED_TESTCASE',
        `Could not map <testcase classname="${classname}" name="${name}"> to a file; it was skipped.`,
        { classname, name },
      );
      continue;
    }

    const { relativeFilePath, classes } = identity;
    const fullTitle = [...classes, name].join(' > ');
    const id = createStableTestCaseId({
      framework: 'pytest',
      relativeFilePath,
      suiteHierarchy: classes,
      fullTitle,
    });
    let record = byId.get(id);
    if (record === undefined) {
      const bracket = name.indexOf('[');
      const lineNumber = Number(line);
      const testCase: TestCase = {
        id,
        stableId: id,
        title: name,
        fullTitle,
        relativeFilePath,
        language: 'python',
        framework: 'pytest',
        suiteHierarchy: [...classes],
        suiteId: ensureSuites(relativeFilePath, classes),
        tags: [],
        ...(line !== undefined && Number.isInteger(lineNumber) && lineNumber >= 0
          ? { sourceLocation: { filePath: relativeFilePath, line: lineNumber + 1 } } // pytest lines are 0-based
          : {}),
        discovery: {
          sourceAvailable: false,
          discoverySource: 'execution',
          adapterId: 'pytest',
          externalId: [relativeFilePath, ...classes, name].join('::'), // pytest node ID
        },
        metadata: {
          junitClassname: classname,
          ...(suiteName !== undefined ? { junitSuite: suiteName } : {}),
          ...(bracket > 0 && name.endsWith(']')
            ? { parameterId: name.slice(bracket + 1, -1) }
            : {}),
          ...(identity.inferred ? { fileInferred: true } : {}),
        },
      };
      record = { testCase, attempts: [], resultId: `res_${executionId}_${String(byId.size + 1)}` };
      byId.set(id, record);
      testCases.push(testCase);
      suites.get(testCase.suiteId ?? '')?.testCaseIds.push(id);
    }

    // A failed test whose teardown also fails is written twice; the second entry belongs to the same attempt.
    const previous = record.attempts.at(-1);
    if (
      previous !== undefined &&
      error !== undefined &&
      failure === undefined &&
      (error.attributes.message ?? '').startsWith('failed on teardown')
    ) {
      record.attempts[record.attempts.length - 1] = {
        ...previous,
        ...(previous.status === 'passed' ? { status: 'failed', rawStatus: 'error' } : {}),
        errors: [...(previous.errors ?? []), errorFrom(error, 'error')],
        durationMs: previous.durationMs + seconds(time),
      };
      continue;
    }

    let raw: string;
    const annotations: Annotation[] = [];
    if (failure !== undefined) {
      raw = 'failed';
    } else if (error !== undefined) {
      raw = 'error';
    } else if (skipped !== undefined) {
      raw = skipped.attributes.type === 'pytest.xfail' ? 'xfail' : 'skipped';
      const reason = clean(skipped.attributes.message) ?? clean(skipped.text);
      annotations.push({
        type: raw === 'xfail' ? 'xfail' : 'skip',
        ...(reason !== undefined ? { description: reason } : {}),
      });
    } else {
      raw = 'passed';
    }
    annotations.push(...properties(element));

    const attemptNumber = record.attempts.length + 1;
    const attachments: Attachment[] = [];
    for (const stream of ['system-out', 'system-err'] as const) {
      const content = element.children
        .filter((child) => child.name === stream)
        .map((child) => child.text)
        .join('');
      // pytest writes `--- Captured Out ---` headers even when nothing was captured.
      if (content.replace(CAPTURE_HEADER, '').trim() !== '') {
        const attachmentId = `${record.resultId}-attempt-${String(attemptNumber)}-${stream}`;
        const body = new TextEncoder().encode(content.replace(ANSI, ''));
        attachmentBodies.set(attachmentId, body);
        attachments.push({
          id: attachmentId,
          name: stream === 'system-out' ? 'stdout' : 'stderr',
          type: 'log',
          contentType: 'text/plain',
          sizeBytes: body.byteLength,
          metadata: { source: 'junit-xml' },
        });
      }
    }
    const errors = [failure, error].flatMap((child) =>
      child !== undefined ? [errorFrom(child, child === failure ? 'failure' : 'error')] : [],
    );
    const { status } = normalizeStatus(raw);
    record.attempts.push({
      attemptNumber,
      status,
      rawStatus: raw,
      durationMs: seconds(time),
      startedAt,
      ...(errors.length > 0 ? { errors } : {}),
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(annotations.length > 0 ? { metadata: { annotations } } : {}),
    });
  }

  const results: TestResult[] = [];
  for (const { testCase, attempts: recorded, resultId } of byId.values()) {
    // Earlier entries of a rerun test (pytest-rerunfailures) carry no failure details: their
    // outcome is unknown, not passed.
    const attempts = recorded.map((attempt, index): TestAttempt => {
      if (index === recorded.length - 1 || attempt.rawStatus !== 'passed') {
        return attempt;
      }
      rerunsWithoutDetails += 1;
      return { ...attempt, status: 'unknown', rawStatus: 'rerun' };
    });
    const last = attempts.at(-1);
    if (last === undefined) {
      continue;
    }
    results.push({
      id: resultId,
      testCaseId: testCase.id,
      executionId,
      status: last.status,
      ...(last.rawStatus !== undefined ? { rawStatus: last.rawStatus } : {}),
      durationMs: attempts.reduce((sum, attempt) => sum + attempt.durationMs, 0),
      startedAt,
      retryCount: attempts.length - 1,
      attempts,
    });
  }

  if (inferredClassnames.size > 0) {
    diagnose(
      'PYTEST_FILE_INFERRED',
      `${String(inferredClassnames.size)} test class path(s) were mapped to files by naming convention because the XML has no file attribute and no matching file was found. Run pytest with "-o junit_family=xunit1" for exact file paths.`,
      { classnames: [...inferredClassnames].slice(0, 20) },
    );
  }
  if (rerunsWithoutDetails > 0) {
    diagnose(
      'JUNIT_RERUN_WITHOUT_DETAILS',
      `${String(rerunsWithoutDetails)} earlier attempt(s) of rerun tests were recorded without an outcome; they are shown with status "unknown".`,
    );
  }

  const durationFromSuites = suiteElements.reduce(
    (sum, suite) => sum + seconds(suite.attributes.time),
    0,
  );
  const durationMs =
    durationFromSuites > 0
      ? durationFromSuites
      : results.reduce((sum, result) => sum + result.durationMs, 0);
  const execution: TestExecution = {
    id: executionId,
    projectName: config.projectName,
    reportTitle: config.title,
    startedAt,
    finishedAt: new Date(Date.parse(startedAt) + durationMs).toISOString(),
    durationMs,
    operatingSystem: { platform: 'unknown' }, // not recorded in JUnit XML
    runtime: { name: 'Python' },
    framework: { id: 'pytest', name: 'pytest' },
    metadata: {
      metadata: {
        source: 'junit-xml',
        ...(hostnames.length > 0 ? { hostname: hostnames.join(', ') } : {}),
        ...(suiteProperties.length > 0 ? { properties: suiteProperties } : {}),
      },
    },
    resultIds: results.map((result) => result.id),
  };

  return {
    execution,
    testCases,
    suites: [...suites.values()],
    results,
    globalErrors,
    diagnostics,
    attachmentBodies,
  };
}

/** `<properties><property name value/></properties>` (pytest `record_property`). */
function properties(element: XmlElement): Annotation[] {
  return element.children
    .filter((child) => child.name === 'properties')
    .flatMap((child) => child.children)
    .filter((child) => child.name === 'property' && child.attributes.name !== undefined)
    .map((child) => {
      const value = child.attributes.value ?? clean(child.text);
      return {
        type: child.attributes.name ?? '',
        ...(value !== undefined ? { description: value } : {}),
      };
    });
}
