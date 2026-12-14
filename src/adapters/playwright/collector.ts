import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  FullConfig,
  FullResult,
  Suite as PwSuite,
  TestCase as PwTestCase,
  TestError as PwTestError,
  TestResult as PwTestResult,
  TestStep as PwTestStep,
} from '@playwright/test/reporter';

import type { ReportWrightConfig } from '../../core/config/types.js';
import type { BrowserInfo } from '../../core/models/common.js';
import type { TestAttempt } from '../../core/models/test-attempt.js';
import type { TestCase } from '../../core/models/test-case.js';
import type { TestResult } from '../../core/models/test-result.js';
import type { TestSuite } from '../../core/models/test-suite.js';
import { normalizeTimestamp } from '../../core/normalization/timestamp.js';
import { createReportMetadata } from '../../core/schema/version.js';
import { mapPlaywrightAttempt } from './mapper/attempt-mapper.js';
import { mapPlaywrightError } from './mapper/error-mapper.js';
import {
  buildPlaywrightExecution,
  extractBrowserInfoFromProject,
} from './mapper/metadata-mapper.js';
import { buildPlaywrightTestResult } from './mapper/result-mapper.js';
import type { MappedPlaywrightStatus } from './mapper/status-mapper.js';
import {
  createDeterministicSuiteId,
  mapPlaywrightSuiteSkeleton,
  mapPlaywrightTestCase,
} from './mapper/test-mapper.js';
import type {
  PlaywrightCollectionDiagnostic,
  PlaywrightExecutionDataset,
  PlaywrightGlobalError,
} from './types.js';
import type { PlaywrightErrorWorkerInfo } from './compat.js';

interface MutableResultState {
  readonly resultId: string;
  readonly testCaseId: string;
  readonly pwTest: PwTestCase;
  readonly projectName: string | undefined;
  readonly browser: BrowserInfo | undefined;
  readonly attempts: TestAttempt[];
  readonly attemptStatuses: MappedPlaywrightStatus[];
  readonly recordedAttemptKeys: Set<string>;
}

interface PendingAttemptState {
  readonly pwTest: PwTestCase;
  readonly pwResult: PwTestResult;
  readonly startedAt: string;
  readonly steps: PwTestStep[];
}

export interface PlaywrightCollectorOptions {
  readonly config: ReportWrightConfig;
  readonly packageVersion: string;
  readonly executionId?: string;
  readonly reportId?: string;
}

/**
 * Stateful collector that translates Playwright reporter lifecycle events into
 * an immutable, framework-independent `PlaywrightExecutionDataset`.
 */
export class PlaywrightCollector {
  private readonly config: ReportWrightConfig;
  private readonly packageVersion: string;
  private readonly executionId: string;
  private readonly reportId: string;

  private pwConfig: FullConfig | undefined;
  private rootDir: string | undefined;
  private startedAt: string = normalizeTimestamp(new Date());

  private readonly suitesById = new Map<string, TestSuite>();
  private readonly pwSuiteToId = new WeakMap<PwSuite, string>();
  private readonly testCasesById = new Map<string, TestCase>();
  private readonly pwTestToLogicalId = new WeakMap<PwTestCase, string>();
  private readonly projectIdRegistry = new Map<string, Map<string, PwTestCase>>();

  private readonly resultStatesByPwTestId = new Map<string, MutableResultState>();
  private readonly pendingAttempts = new Map<string, PendingAttemptState>();
  private readonly globalErrors: PlaywrightGlobalError[] = [];
  private readonly diagnostics: PlaywrightCollectionDiagnostic[] = [];
  private readonly attachmentBodies = new Map<string, Uint8Array>();

  private finalizedDataset: PlaywrightExecutionDataset | undefined;

  constructor(options: PlaywrightCollectorOptions) {
    this.config = options.config;
    this.packageVersion = options.packageVersion;
    this.executionId = options.executionId ?? `exec_pw_${randomUUID()}`;
    this.reportId = options.reportId ?? `rep_pw_${randomUUID()}`;
    this.rootDir = options.config.discovery.rootDir;
  }

  getExecutionId(): string {
    return this.executionId;
  }

  /** Directory test file paths (and therefore test IDs) are relative to, once `onBegin` ran. */
  getRootDir(): string | undefined {
    return this.rootDir;
  }

  /**
   * In-memory attachment bodies keyed by `Attachment.id` (attachments without a file path).
   * Used by report generation; not part of the immutable dataset.
   */
  getAttachmentBodies(): ReadonlyMap<string, Uint8Array> {
    return this.attachmentBodies;
  }

  isFinalized(): boolean {
    return this.finalizedDataset !== undefined;
  }

  onBegin(pwConfig: FullConfig, rootSuite: PwSuite): void {
    if (this.finalizedDataset !== undefined) {
      return;
    }

    this.pwConfig = pwConfig;
    // Test identity paths are relative to this directory; static discovery uses the same one.
    // A relative `discovery.rootDir` is resolved against the Playwright config directory.
    const configured = this.config.discovery.rootDir;
    const configDir =
      pwConfig.configFile !== undefined ? path.dirname(pwConfig.configFile) : process.cwd();
    this.rootDir =
      configured !== undefined ? path.resolve(configDir, configured) : pwConfig.rootDir;
    this.startedAt = normalizeTimestamp(new Date());

    this.registerSuiteTree(rootSuite, undefined);
  }

  onTestBegin(pwTest: PwTestCase, pwResult: PwTestResult): void {
    if (this.finalizedDataset !== undefined) {
      return;
    }

    this.ensureTestRegistered(pwTest);

    const attemptKey = this.getAttemptKey(pwTest, pwResult);
    if (!this.pendingAttempts.has(attemptKey)) {
      const startedAt =
        pwResult.startTime instanceof Date && !Number.isNaN(pwResult.startTime.getTime())
          ? normalizeTimestamp(pwResult.startTime)
          : normalizeTimestamp(new Date());

      this.pendingAttempts.set(attemptKey, {
        pwTest,
        pwResult,
        startedAt,
        steps: [],
      });
    }
  }

  onStepBegin(pwTest: PwTestCase, pwResult: PwTestResult, pwStep: PwTestStep): void {
    if (this.finalizedDataset !== undefined) {
      return;
    }

    const attemptKey = this.getAttemptKey(pwTest, pwResult);
    const pending = this.pendingAttempts.get(attemptKey);
    if (pending !== undefined && pwStep.parent === undefined) {
      pending.steps.push(pwStep);
    }
  }

  onStepEnd(): void {
    // Completed step trees are materialized directly from `pwResult.steps` in `onTestEnd`.
  }

  onTestEnd(pwTest: PwTestCase, pwResult: PwTestResult): void {
    if (this.finalizedDataset !== undefined) {
      return;
    }

    const testCaseId = this.ensureTestRegistered(pwTest);
    const attemptKey = this.getAttemptKey(pwTest, pwResult);
    this.pendingAttempts.delete(attemptKey);

    const state = this.getOrCreateResultState(pwTest, testCaseId);
    if (state.recordedAttemptKeys.has(attemptKey)) {
      this.diagnostics.push({
        code: 'DUPLICATE_TEST_END_EVENT',
        message: `Ignored duplicate onTestEnd event for "${pwTest.title}" (retry ${String(pwResult.retry)}).`,
        timestamp: normalizeTimestamp(new Date()),
        context: { playwrightTestId: pwTest.id, retry: pwResult.retry },
      });
      return;
    }

    state.recordedAttemptKeys.add(attemptKey);

    const mapped = mapPlaywrightAttempt(
      pwTest,
      pwResult,
      state.resultId,
      this.config,
      this.rootDir,
    );

    state.attempts.push(mapped.attempt);
    state.attemptStatuses.push(mapped.mappedStatus);
    this.diagnostics.push(...mapped.diagnostics);
    for (const [id, body] of mapped.attachmentBodies) {
      this.attachmentBodies.set(id, body);
    }
  }

  onError(pwError: PwTestError, workerInfo?: PlaywrightErrorWorkerInfo): void {
    if (this.finalizedDataset !== undefined) {
      return;
    }

    const mappedError = mapPlaywrightError(pwError, this.rootDir);
    const projectName = workerInfo?.project?.name;

    this.globalErrors.push({
      error: mappedError,
      ...(workerInfo?.workerIndex !== undefined ? { workerIndex: workerInfo.workerIndex } : {}),
      ...(workerInfo?.parallelIndex !== undefined
        ? { parallelIndex: workerInfo.parallelIndex }
        : {}),
      ...(projectName !== undefined && projectName.length > 0 ? { projectName } : {}),
      timestamp: normalizeTimestamp(new Date()),
    });
  }

  finalize(fullResult?: FullResult): PlaywrightExecutionDataset {
    if (this.finalizedDataset !== undefined) {
      return this.finalizedDataset;
    }

    this.finalizeIncompleteAttempts();

    const results: TestResult[] = [];
    for (const state of this.resultStatesByPwTestId.values()) {
      const sortedPairs = state.attempts
        .map((attempt, index) => ({
          attempt,
          status: state.attemptStatuses[index],
        }))
        .sort((a, b) => a.attempt.attemptNumber - b.attempt.attemptNumber);

      const attempts = sortedPairs.map((pair) => pair.attempt);
      const statuses = sortedPairs
        .map((pair) => pair.status)
        .filter((item): item is MappedPlaywrightStatus => item !== undefined);

      results.push(
        buildPlaywrightTestResult({
          resultId: state.resultId,
          testCaseId: state.testCaseId,
          executionId: this.executionId,
          pwTest: state.pwTest,
          projectName: state.projectName,
          browser: state.browser,
          attempts,
          attemptStatuses: statuses,
        }),
      );
    }

    const resultIds = results.map((result) => result.id);
    const testCases = [...this.testCasesById.values()];
    const suites = [...this.suitesById.values()];

    const execution = buildPlaywrightExecution({
      executionId: this.executionId,
      reportConfig: this.config,
      pwConfig: this.pwConfig,
      startedAt: this.startedAt,
      fullResult,
      resultIds,
      totalTests: testCases.length,
    });

    const metadata = createReportMetadata({
      reportId: this.reportId,
      reportTitle: this.config.title,
      projectName: this.config.projectName,
      packageVersion: this.packageVersion,
      executionIds: [execution.id],
      metadata: {
        packageName: 'reportwright',
        framework: 'playwright',
      },
    });

    this.finalizedDataset = Object.freeze({
      metadata: Object.freeze(metadata),
      execution: Object.freeze(execution),
      executions: Object.freeze([Object.freeze(execution)]),
      testCases: Object.freeze(testCases),
      suites: Object.freeze(suites),
      results: Object.freeze(results),
      globalErrors: Object.freeze([...this.globalErrors]),
      diagnostics: Object.freeze([...this.diagnostics]),
      executionStatus: fullResult?.status ?? 'unknown',
    });

    return this.finalizedDataset;
  }

  private finalizeIncompleteAttempts(): void {
    for (const [attemptKey, pending] of this.pendingAttempts.entries()) {
      const testCaseId = this.ensureTestRegistered(pending.pwTest);
      const state = this.getOrCreateResultState(pending.pwTest, testCaseId);

      if (!state.recordedAttemptKeys.has(attemptKey)) {
        state.recordedAttemptKeys.add(attemptKey);

        const syntheticResult: PwTestResult = {
          ...pending.pwResult,
          status: 'interrupted',
          steps: pending.pwResult.steps.length > 0 ? pending.pwResult.steps : pending.steps,
        };

        const mapped = mapPlaywrightAttempt(
          pending.pwTest,
          syntheticResult,
          state.resultId,
          this.config,
          this.rootDir,
        );

        state.attempts.push(mapped.attempt);
        state.attemptStatuses.push(mapped.mappedStatus);
        this.diagnostics.push(...mapped.diagnostics, {
          code: 'INCOMPLETE_ATTEMPT_FINALIZED',
          message: `Test "${pending.pwTest.title}" started without onTestEnd and was finalized as interrupted.`,
          timestamp: normalizeTimestamp(new Date()),
          context: {
            playwrightTestId: pending.pwTest.id,
            retry: pending.pwResult.retry,
          },
        });
      }
    }
    this.pendingAttempts.clear();
  }

  private getAttemptKey(pwTest: PwTestCase, pwResult: PwTestResult): string {
    const retryIndex =
      typeof pwResult.retry === 'number' && Number.isFinite(pwResult.retry) ? pwResult.retry : 0;
    return `${pwTest.id}#${String(retryIndex)}`;
  }

  private getOrCreateResultState(pwTest: PwTestCase, testCaseId: string): MutableResultState {
    const existing = this.resultStatesByPwTestId.get(pwTest.id);
    if (existing !== undefined) {
      return existing;
    }

    const project = pwTest.parent.project();
    const projectName = project?.name;
    const browser = extractBrowserInfoFromProject(project);
    const resultId = `res_${this.executionId}_${String(this.resultStatesByPwTestId.size + 1)}`;

    const state: MutableResultState = {
      resultId,
      testCaseId,
      pwTest,
      projectName,
      browser,
      attempts: [],
      attemptStatuses: [],
      recordedAttemptKeys: new Set(),
    };

    this.resultStatesByPwTestId.set(pwTest.id, state);
    return state;
  }

  private registerSuiteTree(pwSuite: PwSuite, parentSuiteId: string | undefined): string {
    const existingId = this.pwSuiteToId.get(pwSuite);
    if (existingId !== undefined) {
      return existingId;
    }

    const suiteId = createDeterministicSuiteId(pwSuite, this.rootDir);
    this.pwSuiteToId.set(pwSuite, suiteId);

    const childSuiteIds: string[] = [];
    for (const child of pwSuite.suites) {
      const childId = this.registerSuiteTree(child, suiteId);
      if (!childSuiteIds.includes(childId)) {
        childSuiteIds.push(childId);
      }
    }

    const testCaseIds: string[] = [];
    for (const pwTest of pwSuite.tests) {
      const testCaseId = this.registerTestCase(pwTest, suiteId);
      if (!testCaseIds.includes(testCaseId)) {
        testCaseIds.push(testCaseId);
      }
    }

    const existingSuite = this.suitesById.get(suiteId);
    if (existingSuite !== undefined) {
      const mergedChildren = [...new Set([...existingSuite.childSuiteIds, ...childSuiteIds])];
      const mergedTests = [...new Set([...existingSuite.testCaseIds, ...testCaseIds])];
      this.suitesById.set(suiteId, {
        ...existingSuite,
        childSuiteIds: mergedChildren,
        testCaseIds: mergedTests,
      });
    } else {
      this.suitesById.set(
        suiteId,
        mapPlaywrightSuiteSkeleton(
          pwSuite,
          suiteId,
          parentSuiteId,
          childSuiteIds,
          testCaseIds,
          this.rootDir,
        ),
      );
    }

    return suiteId;
  }

  private ensureTestRegistered(pwTest: PwTestCase): string {
    const existingId = this.pwTestToLogicalId.get(pwTest);
    if (existingId !== undefined) {
      return existingId;
    }

    const suiteChain: PwSuite[] = [];
    let cursor: PwSuite | undefined = pwTest.parent;
    while (cursor !== undefined) {
      suiteChain.unshift(cursor);
      cursor = cursor.parent;
    }

    let parentId: string | undefined;
    for (const suiteNode of suiteChain) {
      parentId = this.registerSuiteTree(suiteNode, parentId);
    }

    return this.pwTestToLogicalId.get(pwTest) ?? this.registerTestCase(pwTest, parentId);
  }

  private registerTestCase(pwTest: PwTestCase, parentSuiteId: string | undefined): string {
    const alreadyMapped = this.pwTestToLogicalId.get(pwTest);
    if (alreadyMapped !== undefined) {
      return alreadyMapped;
    }

    const projectKey = `${pwTest.parent.project()?.name ?? 'default'}#${String(pwTest.repeatEachIndex)}`;
    let seenInProject = this.projectIdRegistry.get(projectKey);
    if (seenInProject === undefined) {
      seenInProject = new Map();
      this.projectIdRegistry.set(projectKey, seenInProject);
    }

    const discoveredAt = this.startedAt;
    let mapped = mapPlaywrightTestCase({
      pwTest,
      ...(this.rootDir !== undefined ? { rootDir: this.rootDir } : {}),
      ...(parentSuiteId !== undefined ? { parentSuiteId } : {}),
      discoveredAt,
    });

    const collidingTest = seenInProject.get(mapped.testCase.id);
    if (collidingTest !== undefined && collidingTest !== pwTest) {
      mapped = mapPlaywrightTestCase({
        pwTest,
        ...(this.rootDir !== undefined ? { rootDir: this.rootDir } : {}),
        ...(parentSuiteId !== undefined ? { parentSuiteId } : {}),
        disambiguateWithLocation: true,
        discoveredAt,
      });
    } else {
      seenInProject.set(mapped.testCase.id, pwTest);
    }

    this.diagnostics.push(...mapped.diagnostics);
    this.pwTestToLogicalId.set(pwTest, mapped.testCase.id);

    if (!this.testCasesById.has(mapped.testCase.id)) {
      this.testCasesById.set(mapped.testCase.id, mapped.testCase);
    }

    return mapped.testCase.id;
  }
}
