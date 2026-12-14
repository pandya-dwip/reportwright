import type {
  FullConfig,
  FullProject,
  FullResult,
  Suite as PwSuite,
  TestCase as PwTestCase,
  TestResult as PwTestResult,
  TestStep as PwTestStep,
  WorkerInfo,
} from '@playwright/test/reporter';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import packageJson from '../../../../package.json' with { type: 'json' };
import { REPORTWRIGHT_VERSION } from '../../../../src/core/version.js';
import type * as DiscoverModule from '../../../../src/discovery/discover.js';
import { discoverTests } from '../../../../src/discovery/discover.js';
import {
  ConfigValidationError,
  createAdapterRegistry,
  parseReportDocument,
  type ReportDocument,
} from '../../../../src/index.js';
import {
  createPlaywrightReporter as createReporter,
  playwrightAdapter,
  registerPlaywrightAdapter,
  type PlaywrightExecutionDataset,
} from '../../../../src/playwright.js';
import { createTempProject, removeTempProject } from '../../../helpers/temp-project.js';

// Real discovery by default; individual tests count calls or force a failure.
vi.mock('../../../../src/discovery/discover.js', async (importOriginal) => {
  const actual = await importOriginal<typeof DiscoverModule>();
  return { ...actual, discoverTests: vi.fn(actual.discoverTests) };
});

/** These lifecycle tests use mock data; report generation is covered by the generator tests. */
const createPlaywrightReporter: typeof createReporter = (options) =>
  createReporter({ ...options, report: { enabled: false, ...options?.report } });

function createMockProject(name: string, use: FullProject['use'] = {}, retries = 1): FullProject {
  return {
    name,
    use,
    dependencies: [],
    grep: /.*/,
    grepInvert: null,
    ignoreSnapshots: false,
    metadata: {},
    outputDir: '/repo/test-results',
    repeatEach: 1,
    retries,
    snapshotDir: '/repo/snapshots',
    testDir: '/repo/tests',
    testIgnore: [],
    testMatch: '**/*.spec.ts',
    timeout: 30000,
  };
}

function createMockConfig(projects: FullProject[], rootDir = '/repo'): FullConfig {
  return {
    projects,
    filteredProjects: projects,
    reporter: [],
    webServer: null,
    argv: [],
    failOnFlakyTests: false,
    forbidOnly: false,
    fullyParallel: true,
    globalSetup: null,
    globalTeardown: null,
    globalTimeout: 0,
    grep: /.*/,
    grepInvert: null,
    maxFailures: 0,
    metadata: {},
    preserveOutput: 'failures-only',
    quiet: false,
    reportSlowTests: null,
    rootDir,
    shard: null,
    tags: ['@e2e'],
    updateSnapshots: 'missing',
    updateSourceMethod: 'patch',
    version: '1.51.1',
    workers: 2,
  };
}

function createSuiteNode(
  type: PwSuite['type'],
  title: string,
  parent: PwSuite | undefined,
  projectObj: FullProject | undefined,
  location?: { file: string; line: number; column: number },
): PwSuite {
  const suites: PwSuite[] = [];
  const tests: PwTestCase[] = [];
  const suite: PwSuite = {
    type,
    title,
    ...(parent !== undefined ? { parent } : {}),
    ...(location !== undefined ? { location } : {}),
    suites,
    tests,
    project: () => projectObj,
    allTests: () => [...tests, ...suites.flatMap((child) => child.allTests())],
    entries: () => [...suites, ...tests],
    titlePath: () => [...(parent !== undefined ? parent.titlePath() : []), title],
  };
  if (parent !== undefined) {
    parent.suites.push(suite);
  }
  return suite;
}

function createPwTest(
  id: string,
  title: string,
  parent: PwSuite,
  location: { file: string; line: number; column: number },
  options?: {
    tags?: string[];
    expectedStatus?: PwTestCase['expectedStatus'];
    outcome?: PwTestCase['outcome'];
  },
): PwTestCase {
  const results: PwTestResult[] = [];
  const testCase: PwTestCase = {
    id,
    title,
    parent,
    location,
    annotations: [],
    expectedStatus: options?.expectedStatus ?? 'passed',
    repeatEachIndex: 0,
    results,
    retries: 1,
    tags: options?.tags ?? [],
    timeout: 30000,
    type: 'test',
    ok: () => true,
    outcome: options?.outcome ?? (() => 'expected'),
    titlePath: () => [...parent.titlePath(), title],
  };
  parent.tests.push(testCase);
  return testCase;
}

function createPwStep(
  title: string,
  category: string,
  duration: number,
  options?: {
    subtitle?: string;
    error?: PwTestStep['error'];
    steps?: PwTestStep[];
    parent?: PwTestStep;
  },
): PwTestStep {
  const step: PwTestStep = {
    title,
    category,
    duration,
    startTime: new Date('2026-12-10T10:00:01.000Z'),
    annotations: [],
    attachments: [],
    steps: options?.steps ?? [],
    ...(options?.subtitle !== undefined ? { subtitle: options.subtitle } : {}),
    ...(options?.error !== undefined ? { error: options.error } : {}),
    ...(options?.parent !== undefined ? { parent: options.parent } : {}),
    titlePath: () => [title],
  };
  return step;
}

function createPwResult(
  overrides: Partial<PwTestResult> & {
    status: PwTestResult['status'];
    retry?: number;
  },
): PwTestResult {
  return {
    annotations: [],
    attachments: [],
    duration: 120,
    errors: [],
    parallelIndex: 0,
    retry: overrides.retry ?? 0,
    startTime: new Date('2026-12-10T10:00:01.000Z'),
    stderr: [],
    stdout: [],
    steps: [],
    workerIndex: 0,
    ...overrides,
  };
}

describe('ReportWrightPlaywrightReporter lifecycle & adapter integration', () => {
  it('validates configuration via M2 ConfigValidationError', () => {
    expect(() =>
      createPlaywrightReporter({
        theme: 'invalid-theme' as never,
      }),
    ).toThrow(ConfigValidationError);
  });

  it('handles empty suites, printsToStdio, and idempotent onEnd/onExit finalization', async () => {
    const onComplete = vi.fn<(dataset: PlaywrightExecutionDataset) => void>();
    const reporter = createPlaywrightReporter({
      title: 'Empty Run',
      projectName: 'empty-app',
      executionId: 'exec-empty',
      reportId: 'rep-empty',
      onComplete,
    });

    expect(reporter.printsToStdio()).toBe(false);
    expect(reporter.isFinalized()).toBe(false);
    expect(reporter.getDataset()).toBeUndefined();

    const project = createMockProject('chromium', { browserName: 'chromium', headless: true });
    const config = createMockConfig([project]);
    const root = createSuiteNode('root', '', undefined, undefined);

    reporter.onBegin(config, root);
    const fullResult: FullResult = {
      status: 'passed',
      startTime: new Date('2026-12-10T10:00:00.000Z'),
      duration: 15,
    };

    await reporter.onEnd(fullResult);
    await reporter.onExit();
    await reporter.onEnd(fullResult);

    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(reporter.isFinalized()).toBe(true);

    const dataset = reporter.getDataset();
    expect(dataset).toBeDefined();
    expect(dataset?.testCases).toEqual([]);
    expect(dataset?.results).toEqual([]);
    expect(dataset?.execution.id).toBe('exec-empty');
    expect(dataset?.metadata.reportId).toBe('rep-empty');
    expect(dataset?.execution.browser).toEqual({ name: 'chromium', headless: true });
  });

  it('deduplicates logical TestCases across projects while preserving separate TestResults and retry history', async () => {
    const registry = createAdapterRegistry();
    let captured: PlaywrightExecutionDataset | undefined;

    const reporter = createPlaywrightReporter({
      title: 'Cross-Browser Suite',
      projectName: 'web-portal',
      registry,
      onComplete: (dataset) => {
        captured = dataset;
      },
    });

    expect(registry.has('playwright')).toBe(true);

    const chromium = createMockProject('chromium', { browserName: 'chromium', headless: true });
    const firefox = createMockProject('firefox', { browserName: 'firefox', headless: true });
    // Custom project without explicit browser metadata should NOT invent a browser name
    const apiProject = createMockProject('api-tests', {});

    const config = createMockConfig([chromium, firefox, apiProject]);
    const root = createSuiteNode('root', '', undefined, undefined);

    const crProjectSuite = createSuiteNode('project', 'chromium', root, chromium);
    const crFileSuite = createSuiteNode(
      'file',
      'tests/checkout.spec.ts',
      crProjectSuite,
      chromium,
      {
        file: '/repo/tests/checkout.spec.ts',
        line: 1,
        column: 1,
      },
    );
    const crDescribe = createSuiteNode('describe', 'Checkout', crFileSuite, chromium, {
      file: '/repo/tests/checkout.spec.ts',
      line: 4,
      column: 6,
    });
    const crTest = createPwTest(
      'pw-cr-1',
      'completes payment',
      crDescribe,
      {
        file: '/repo/tests/checkout.spec.ts',
        line: 6,
        column: 7,
      },
      {
        tags: ['@smoke'],
        outcome: () => 'flaky',
      },
    );

    const ffProjectSuite = createSuiteNode('project', 'firefox', root, firefox);
    const ffFileSuite = createSuiteNode('file', 'tests/checkout.spec.ts', ffProjectSuite, firefox, {
      file: '/repo/tests/checkout.spec.ts',
      line: 1,
      column: 1,
    });
    const ffDescribe = createSuiteNode('describe', 'Checkout', ffFileSuite, firefox, {
      file: '/repo/tests/checkout.spec.ts',
      line: 4,
      column: 6,
    });
    const ffTest = createPwTest(
      'pw-ff-1',
      'completes payment',
      ffDescribe,
      {
        file: '/repo/tests/checkout.spec.ts',
        line: 6,
        column: 7,
      },
      {
        tags: ['@smoke'],
      },
    );

    const apiSuite = createSuiteNode('project', 'api-tests', root, apiProject);
    const apiFileSuite = createSuiteNode('file', 'tests/api.spec.ts', apiSuite, apiProject, {
      file: '/repo/tests/api.spec.ts',
      line: 1,
      column: 1,
    });
    const skippedTest = createPwTest(
      'pw-api-1',
      'deprecated endpoint',
      apiFileSuite,
      {
        file: '/repo/tests/api.spec.ts',
        line: 5,
        column: 3,
      },
      {
        expectedStatus: 'skipped',
        outcome: () => 'skipped',
      },
    );

    reporter.onBegin(config, root);

    // Chromium attempt 1 (failed with nested step + error without stack)
    const childStep = createPwStep('Click Submit', 'pw:api', 40, {
      subtitle: 'getByRole("button")',
      error: { message: 'TimeoutError: Button not clickable' },
    });
    const parentStep = createPwStep('Submit checkout form', 'test.step', 100, {
      steps: [childStep],
      error: { message: 'TimeoutError: Button not clickable' },
    });

    const crAttempt1 = createPwResult({
      status: 'failed',
      retry: 0,
      duration: 500,
      workerIndex: 0,
      errors: [{ message: 'TimeoutError: Button not clickable' }, { value: 'non-error string' }],
      steps: [parentStep],
    });
    const crAttempt2 = createPwResult({
      status: 'passed',
      retry: 1,
      duration: 220,
      workerIndex: 1,
    });

    reporter.onTestBegin(crTest, crAttempt1);
    reporter.onTestEnd(crTest, crAttempt1);
    reporter.onTestBegin(crTest, crAttempt2);
    reporter.onTestEnd(crTest, crAttempt2);

    // Firefox timed out
    const ffAttempt1 = createPwResult({
      status: 'timedOut',
      retry: 0,
      duration: 30000,
      errors: [
        { message: 'Test timeout of 30000ms exceeded.', stack: 'TimeoutError: ...\n at ...' },
      ],
    });
    reporter.onTestBegin(ffTest, ffAttempt1);
    reporter.onTestEnd(ffTest, ffAttempt1);

    // Skipped API test
    const apiSkipped = createPwResult({
      status: 'skipped',
      retry: 0,
      duration: 0,
      workerIndex: -1,
    });
    reporter.onTestBegin(skippedTest, apiSkipped);
    reporter.onTestEnd(skippedTest, apiSkipped);

    // Global error via onError
    const workerInfo: WorkerInfo = { config, project: chromium, parallelIndex: 0, workerIndex: 0 };
    reporter.onError(
      { message: 'Unhandled worker exception', stack: 'Error: Unhandled worker exception' },
      workerInfo,
    );

    await reporter.onEnd({
      status: 'failed',
      startTime: new Date('2026-12-10T10:00:00.000Z'),
      duration: 31000,
    });

    expect(captured).toBeDefined();
    if (captured === undefined) {
      return;
    }

    // Only 2 logical TestCases (checkout test deduplicated across chromium + firefox, plus api test)
    expect(captured.testCases).toHaveLength(2);
    const checkoutCase = captured.testCases.find((tc) => tc.title === 'completes payment');
    expect(checkoutCase).toBeDefined();
    expect(checkoutCase?.suiteHierarchy).toEqual(['Checkout']);
    expect(checkoutCase?.tags).toEqual(['@smoke']);
    expect(checkoutCase?.relativeFilePath).toBe('tests/checkout.spec.ts');

    // 3 separate TestResults (chromium, firefox, api-tests)
    expect(captured.results).toHaveLength(3);
    const crResult = captured.results.find((r) => r.projectName === 'chromium');
    const ffResult = captured.results.find((r) => r.projectName === 'firefox');
    const apiResult = captured.results.find((r) => r.projectName === 'api-tests');

    expect(crResult?.testCaseId).toBe(checkoutCase?.id);
    expect(ffResult?.testCaseId).toBe(checkoutCase?.id);
    expect(crResult?.status).toBe('passed');
    expect(crResult?.retryCount).toBe(1);
    expect(crResult?.attempts).toHaveLength(2);
    expect(crResult?.attempts[0]?.attemptNumber).toBe(1);
    expect(crResult?.attempts[0]?.status).toBe('failed');
    expect(crResult?.attempts[0]?.errors).toHaveLength(2);
    expect(crResult?.attempts[0]?.errors?.[0]?.stack).toBeUndefined();
    expect(crResult?.attempts[0]?.steps?.[0]?.steps).toHaveLength(1);
    expect(crResult?.attempts[0]?.steps?.[0]?.steps?.[0]?.parentStepId).toBe(
      crResult?.attempts[0]?.steps?.[0]?.id,
    );
    expect(crResult?.attempts[1]?.attemptNumber).toBe(2);
    expect(crResult?.attempts[1]?.status).toBe('passed');

    expect(ffResult?.status).toBe('timedOut');
    expect(ffResult?.browser).toEqual({ name: 'firefox', headless: true });

    expect(apiResult?.status).toBe('skipped');
    expect(apiResult?.browser).toBeUndefined();
    expect(apiResult?.attempts[0]?.workerIndex).toBeUndefined();

    // Global error preserved separately
    expect(captured.globalErrors).toHaveLength(1);
    expect(captured.globalErrors[0]?.error.message).toContain('Unhandled worker exception');
    expect(captured.globalErrors[0]?.projectName).toBe('chromium');

    // Execution metadata and referential integrity
    expect(captured.execution.projects).toEqual(['chromium', 'firefox', 'api-tests']);
    expect(captured.execution.browsers).toEqual([
      { name: 'chromium', headless: true },
      { name: 'firefox', headless: true },
    ]);
    expect(captured.execution.resultIds).toHaveLength(3);
    for (const result of captured.results) {
      expect(captured.testCases.some((tc) => tc.id === result.testCaseId)).toBe(true);
      expect(result.executionId).toBe(captured.execution.id);
    }
  });

  it('finalizes interrupted in-flight attempts cleanly when onTestEnd is never delivered', async () => {
    const reporter = createPlaywrightReporter({ executionId: 'exec-interrupted' });
    const project = createMockProject('chromium', { browserName: 'chromium' });
    const config = createMockConfig([project]);
    const root = createSuiteNode('root', '', undefined, undefined);
    const projSuite = createSuiteNode('project', 'chromium', root, project);
    const fileSuite = createSuiteNode('file', 'tests/hang.spec.ts', projSuite, project, {
      file: '/repo/tests/hang.spec.ts',
      line: 1,
      column: 1,
    });
    const hangingTest = createPwTest('pw-hang', 'hangs mid-step', fileSuite, {
      file: '/repo/tests/hang.spec.ts',
      line: 3,
      column: 1,
    });

    reporter.onBegin(config, root);
    const inFlightResult = createPwResult({ status: 'interrupted', retry: 0, duration: 500 });
    const activeStep = createPwStep('Wait for response', 'pw:api', -1);

    reporter.onTestBegin(hangingTest, inFlightResult);
    reporter.onStepBegin(hangingTest, inFlightResult, activeStep);

    await reporter.onEnd({
      status: 'interrupted',
      startTime: new Date('2026-12-10T10:00:00.000Z'),
      duration: 500,
    });

    const dataset = reporter.getDataset();
    expect(dataset?.executionStatus).toBe('interrupted');
    expect(dataset?.results).toHaveLength(1);
    expect(dataset?.results[0]?.status).toBe('interrupted');
    expect(dataset?.results[0]?.attempts[0]?.steps).toHaveLength(1);
    expect(dataset?.results[0]?.attempts[0]?.steps?.[0]?.status).toBe('interrupted');
    expect(dataset?.diagnostics.some((d) => d.code === 'INCOMPLETE_ATTEMPT_FINALIZED')).toBe(true);
  });

  it('disables collection cleanly when enabled is false', async () => {
    const onComplete = vi.fn();
    const reporter = createPlaywrightReporter({
      enabled: false,
      onComplete,
    });

    expect(reporter.isEnabled()).toBe(false);
    await reporter.onEnd({
      status: 'passed',
      startTime: new Date('2026-12-10T10:00:00.000Z'),
      duration: 0,
    });

    expect(reporter.getDataset()).toBeUndefined();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('registers playwrightAdapter explicitly and normalizes a Playwright snapshot', async () => {
    const registry = createAdapterRegistry();
    registerPlaywrightAdapter(registry);

    const registered = registry.getOrThrow('playwright');
    expect(registered).toBe(playwrightAdapter);
    expect(registered.capabilities).toEqual({
      supportsDiscovery: true,
      supportsExecution: true,
    });
    expect(registry.listByCapability('discovery')).toEqual([playwrightAdapter]);

    const project = createMockProject('chromium', { browserName: 'chromium' });
    const config = createMockConfig([project]);
    const root = createSuiteNode('root', '', undefined, undefined);
    const projSuite = createSuiteNode('project', 'chromium', root, project);
    const fileSuite = createSuiteNode('file', 'tests/smoke.spec.ts', projSuite, project, {
      file: '/repo/tests/smoke.spec.ts',
      line: 1,
      column: 1,
    });
    const pwTest = createPwTest('pw-smoke', 'passes', fileSuite, {
      file: '/repo/tests/smoke.spec.ts',
      line: 2,
      column: 1,
    });
    pwTest.results.push(createPwResult({ status: 'passed', retry: 0, duration: 50 }));

    const normalized = await registered.execution?.normalizeExecution({
      executionId: 'exec-snapshot-1',
      config: createPlaywrightReporter().getConfig(),
      rawData: {
        config,
        suite: root,
        fullResult: {
          status: 'passed',
          startTime: new Date('2026-12-10T10:00:00.000Z'),
          duration: 60,
        },
      },
    });

    expect(normalized).toBeDefined();
    expect(normalized?.execution.id).toBe('exec-snapshot-1');
    expect(normalized?.testCases).toHaveLength(1);
    expect(normalized?.results).toHaveLength(1);
    expect(normalized?.results[0]?.status).toBe('passed');
  });
});

function buildCheckoutRun(): {
  config: FullConfig;
  root: PwSuite;
  started: PwTestCase;
  neverStarted: PwTestCase;
} {
  const project = createMockProject('chromium', { browserName: 'chromium' }, 2);
  const config = createMockConfig([project]);
  const file = '/repo/tests/cart.spec.ts';
  const root = createSuiteNode('root', '', undefined, undefined);
  const projectSuite = createSuiteNode('project', 'chromium', root, project);
  const fileSuite = createSuiteNode('file', 'tests/cart.spec.ts', projectSuite, project, {
    file,
    line: 1,
    column: 1,
  });
  const outer = createSuiteNode('describe', 'Cart', fileSuite, project, {
    file,
    line: 3,
    column: 6,
  });
  const inner = createSuiteNode('describe', 'Coupons', outer, project, {
    file,
    line: 5,
    column: 8,
  });
  const started = createPwTest('pw-cart-1', 'applies coupon', inner, {
    file,
    line: 7,
    column: 9,
  });
  const neverStarted = createPwTest('pw-cart-2', 'removes coupon', inner, {
    file,
    line: 12,
    column: 9,
  });
  return { config, root, started, neverStarted };
}

describe('ReportWrightPlaywrightReporter data integrity', () => {
  it('keeps every attempt and its evidence when all retries fail', async () => {
    const reporter = createPlaywrightReporter({ executionId: 'exec-all-fail' });
    const { config, root, started } = buildCheckoutRun();
    reporter.onBegin(config, root);

    const failingStep = createPwStep('Apply coupon', 'test.step', 50, {
      error: { message: 'expect(received).toBe(expected)' },
    });
    const attempts = [
      createPwResult({
        status: 'failed',
        retry: 0,
        errors: [{ message: 'first failure' }],
        steps: [failingStep],
      }),
      createPwResult({ status: 'timedOut', retry: 1, errors: [{ message: 'second failure' }] }),
      createPwResult({ status: 'failed', retry: 2, errors: [{ message: 'third failure' }] }),
    ];
    for (const attempt of attempts) {
      reporter.onTestBegin(started, attempt);
      reporter.onTestEnd(started, attempt);
    }
    await reporter.onEnd({ status: 'failed', startTime: new Date(), duration: 1000 });

    const result = reporter.getDataset()?.results[0];
    expect(result?.status).toBe('failed');
    expect(result?.retryCount).toBe(2);
    expect(result?.durationMs).toBe(360);
    expect(result?.attempts.map((a) => a.attemptNumber)).toEqual([1, 2, 3]);
    expect(result?.attempts.map((a) => a.status)).toEqual(['failed', 'timedOut', 'failed']);
    expect(result?.attempts.map((a) => a.errors?.[0]?.message)).toEqual([
      'first failure',
      'second failure',
      'third failure',
    ]);
    expect(result?.attempts[0]?.steps?.[0]?.status).toBe('failed');
    expect(result?.attempts[0]?.steps?.[0]?.error?.message).toContain('toBe');
    expect(result?.attempts[1]?.metadata?.timeoutMs).toBe(30000);
    expect(result?.attempts[0]?.metadata?.timeoutMs).toBeUndefined();
  });

  it('builds a consistent suite tree, source locations, and runtime metadata', async () => {
    const reporter = createPlaywrightReporter({ executionId: 'exec-tree' });
    const { config, root, started, neverStarted } = buildCheckoutRun();
    reporter.onBegin(config, root);
    const passed = createPwResult({ status: 'passed', retry: 0 });
    reporter.onTestBegin(started, passed);
    reporter.onTestEnd(started, passed);
    await reporter.onEnd({ status: 'passed', startTime: new Date(), duration: 200 });

    const dataset = reporter.getDataset();
    if (dataset === undefined) {
      throw new Error('dataset was not finalized');
    }

    // Suite tree: unique IDs, bidirectional parent/child links, valid test membership.
    const suiteIds = dataset.suites.map((s) => s.id);
    expect(new Set(suiteIds).size).toBe(suiteIds.length);
    const suitesById = new Map(dataset.suites.map((s) => [s.id, s]));
    for (const suite of dataset.suites) {
      for (const childId of suite.childSuiteIds) {
        expect(suitesById.get(childId)?.parentSuiteId).toBe(suite.id);
      }
      for (const testCaseId of suite.testCaseIds) {
        expect(dataset.testCases.some((tc) => tc.id === testCaseId)).toBe(true);
      }
    }
    expect(dataset.suites.map((s) => s.metadata?.playwrightSuiteType)).toEqual([
      'describe',
      'describe',
      'file',
      'project',
      'root',
    ]);

    // Test case maps to innermost describe suite with a project-relative source location.
    const applied = dataset.testCases.find((tc) => tc.title === 'applies coupon');
    expect(applied?.fullTitle).toBe('Cart > Coupons > applies coupon');
    expect(applied?.sourceLocation).toEqual({ filePath: 'tests/cart.spec.ts', line: 7, column: 9 });
    expect(suitesById.get(applied?.suiteId ?? '')?.title).toBe('Coupons');
    expect(applied?.discovery?.externalId).toBe('pw-cart-1');

    // A test that never started stays a known TestCase with no invented result.
    const unstarted = dataset.testCases.find((tc) => tc.title === 'removes coupon');
    expect(unstarted).toBeDefined();
    expect(dataset.results.some((r) => r.testCaseId === unstarted?.id)).toBe(false);
    expect(neverStarted.results).toHaveLength(0);

    expect(dataset.execution.runtime).toEqual({
      name: 'node',
      version: process.version.replace(/^v/, ''),
    });
    expect(dataset.execution.operatingSystem.platform).toBe(process.platform);
    expect(dataset.execution.framework.version).toBe('1.51.1');
    expect(dataset.execution.metadata?.maxRetries).toBe(2);
    expect(dataset.execution.browser?.version).toBeUndefined();
  });

  it('produces identical test case and suite IDs across independent runs', async () => {
    const collect = async (): Promise<PlaywrightExecutionDataset | undefined> => {
      const reporter = createPlaywrightReporter();
      const { config, root } = buildCheckoutRun();
      reporter.onBegin(config, root);
      await reporter.onEnd({ status: 'passed', startTime: new Date(), duration: 0 });
      return reporter.getDataset();
    };
    const first = await collect();
    const second = await collect();

    expect(first?.execution.id).not.toBe(second?.execution.id);
    expect(first?.testCases.map((tc) => tc.id)).toEqual(second?.testCases.map((tc) => tc.id));
    expect(first?.suites.map((s) => s.id)).toEqual(second?.suites.map((s) => s.id));
  });

  it('maps unexpected passes and tolerates out-of-order, duplicate, and late events', async () => {
    const reporter = createPlaywrightReporter();
    const { config, root } = buildCheckoutRun();
    const fileSuite = root.suites[0]?.suites[0];
    if (fileSuite === undefined) {
      throw new Error('fixture missing file suite');
    }
    const knownBug = createPwTest(
      'pw-known-bug',
      'known bug',
      fileSuite,
      { file: '/repo/tests/cart.spec.ts', line: 20, column: 1 },
      { expectedStatus: 'failed' },
    );
    reporter.onBegin(config, root);

    // onTestEnd without a preceding onTestBegin, then delivered twice.
    const unexpectedPass = createPwResult({ status: 'passed', retry: 0 });
    reporter.onTestEnd(knownBug, unexpectedPass);
    reporter.onTestEnd(knownBug, unexpectedPass);
    await reporter.onEnd({ status: 'failed', startTime: new Date(), duration: 10 });

    // Events after finalization are ignored.
    reporter.onTestEnd(knownBug, createPwResult({ status: 'failed', retry: 1 }));
    reporter.onError({ message: 'late error' });

    const dataset = reporter.getDataset();
    expect(dataset?.results).toHaveLength(1);
    const result = dataset?.results[0];
    expect(result?.status).toBe('failed');
    expect(result?.rawStatus).toBe('passed');
    expect(result?.metadata?.unexpectedPass).toBe(true);
    expect(result?.attempts).toHaveLength(1);
    expect(dataset?.globalErrors).toHaveLength(0);
    expect(dataset?.diagnostics.map((d) => d.code)).toContain('DUPLICATE_TEST_END_EVENT');
    expect(Object.isFrozen(dataset?.results)).toBe(true);
  });

  it('stamps report metadata with the package version', async () => {
    expect(REPORTWRIGHT_VERSION).toBe(packageJson.version);
    const reporter = createPlaywrightReporter();
    reporter.onBegin(createMockConfig([]), createSuiteNode('root', '', undefined, undefined));
    await reporter.onEnd({ status: 'passed', startTime: new Date(), duration: 0 });
    expect(reporter.getDataset()?.metadata.packageVersion).toBe(packageJson.version);
  });
});

describe('ReportWrightPlaywrightReporter static discovery', () => {
  const finished: FullResult = {
    status: 'passed',
    startTime: new Date('2026-12-10T10:00:00.000Z'),
    duration: 5,
  };

  function readReport(reporter: ReturnType<typeof createReporter>): ReportDocument {
    return parseReportDocument(
      fs.readFileSync(reporter.getReportResult()?.dataJsonPath ?? '', 'utf8'),
    );
  }

  async function runReporter(
    rootDir: string,
    discovery: { enabled: boolean },
  ): Promise<ReturnType<typeof createReporter>> {
    const reporter = createReporter({ outputDir: path.join(rootDir, 'out'), discovery });
    const project = createMockProject('chromium', { browserName: 'chromium' });
    const root = createSuiteNode('root', '', undefined, undefined);
    reporter.onBegin(
      {
        ...createMockConfig([project], rootDir),
        configFile: path.join(rootDir, 'playwright.config.ts'),
      },
      root,
    );
    await reporter.onEnd(finished);
    await reporter.onExit();
    return reporter;
  }

  it('scans once when enabled and merges the result into the report', async () => {
    const dir = createTempProject({
      'login.spec.ts':
        "import { test } from '@playwright/test';\ntest('signs in', async () => {});\n",
    });
    vi.mocked(discoverTests).mockClear();
    try {
      const reporter = await runReporter(dir, { enabled: true });
      expect(discoverTests).toHaveBeenCalledTimes(1);
      expect(reporter.getDiscoveryResult()?.testCases.map((test) => test.title)).toEqual([
        'signs in',
      ]);
      const doc = readReport(reporter);
      expect(doc.dataset.testCases[0]?.discovery?.discoverySource).toBe('static');
      expect(doc.summary.discovery).toMatchObject({ discovered: 1, executed: 0, unexecuted: 1 });
    } finally {
      removeTempProject(dir);
    }
  });

  it('does not scan when discovery is disabled', async () => {
    const dir = createTempProject({ 'login.spec.ts': "test('signs in', () => {});\n" });
    vi.mocked(discoverTests).mockClear();
    try {
      const reporter = await runReporter(dir, { enabled: false });
      expect(discoverTests).not.toHaveBeenCalled();
      expect(reporter.getDiscoveryResult()).toBeUndefined();
      expect(reporter.getReportResult()).toBeDefined();
      const doc = readReport(reporter);
      expect(doc.dataset.discovery).toBeUndefined();
      expect(doc.summary.discovery).toBeNull();
    } finally {
      removeTempProject(dir);
    }
  });

  it('keeps the execution report and warns when discovery fails', async () => {
    const dir = createTempProject({});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.mocked(discoverTests).mockRejectedValueOnce(new Error('parser exploded'));
    try {
      const reporter = await runReporter(dir, { enabled: true });
      expect(reporter.getReportError()).toBeUndefined();
      expect(reporter.getDiscoveryResult()).toBeUndefined();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('parser exploded'));
      const doc = readReport(reporter);
      expect(doc.dataset.discovery).toBeUndefined();
      expect(doc.dataset.diagnostics?.map((item) => item.code)).toContain('DISCOVERY_FAILED');
      expect(reporter.getDataset()?.execution.id).toBeDefined();
    } finally {
      warn.mockRestore();
      removeTempProject(dir);
    }
  });
});
