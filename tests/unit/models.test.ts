import { describe, expect, expectTypeOf, it } from 'vitest';

import type {
  Attachment,
  ReportMetadata,
  TestAttempt,
  TestCase,
  TestExecution,
  TestResult,
  TestStatus,
  TestStep,
  TestSuite,
} from '../../src/index.js';

describe('Core domain models', () => {
  it('enforces required fields and allows omitting optional fields at compile time', () => {
    const minimalTestCase: TestCase = {
      id: 'tc-minimal',
      title: 'renders login form',
      fullTitle: 'Auth > renders login form',
      language: 'typescript',
      framework: 'playwright',
      suiteHierarchy: ['Auth'],
      tags: [],
    };

    const minimalSuite: TestSuite = {
      id: 'suite-minimal',
      title: 'Auth',
      childSuiteIds: [],
      testCaseIds: ['tc-minimal'],
      framework: 'playwright',
      language: 'typescript',
    };

    const minimalExecution: TestExecution = {
      id: 'exec-minimal',
      projectName: 'web-app',
      reportTitle: 'Nightly Run',
      startedAt: '2026-12-10T08:00:00.000Z',
      operatingSystem: { platform: 'linux' },
      runtime: { name: 'node' },
      framework: { id: 'playwright', name: 'Playwright Test' },
      resultIds: [],
    };

    const minimalAttempt: TestAttempt = {
      attemptNumber: 1,
      status: 'passed',
      durationMs: 120,
      startedAt: '2026-12-10T08:00:01.000Z',
    };

    const minimalResult: TestResult = {
      id: 'res-minimal',
      testCaseId: 'tc-minimal',
      executionId: 'exec-minimal',
      status: 'passed',
      durationMs: 120,
      startedAt: '2026-12-10T08:00:01.000Z',
      retryCount: 0,
      attempts: [minimalAttempt],
    };

    const minimalStep: TestStep = {
      id: 'step-1',
      title: 'Navigate to /login',
      durationMs: 45,
      status: 'passed',
    };

    const minimalAttachment: Attachment = {
      id: 'att-1',
      name: 'failure-screenshot',
      type: 'screenshot',
      contentType: 'image/png',
      relativePath: 'attachments/failure.png',
    };

    const reportMetadata: ReportMetadata = {
      reportId: 'rep-1',
      reportTitle: 'Nightly Run',
      projectName: 'web-app',
      packageVersion: '0.1.0',
      generatedAt: '2026-12-10T08:05:00.000Z',
      executionIds: ['exec-minimal'],
      schemaVersion: '1.0.0',
    };

    expectTypeOf(minimalTestCase).toExtend<TestCase>();
    expectTypeOf(minimalSuite).toExtend<TestSuite>();
    expectTypeOf(minimalExecution).toExtend<TestExecution>();
    expectTypeOf(minimalResult).toExtend<TestResult>();
    expectTypeOf(minimalAttempt).toExtend<TestAttempt>();
    expectTypeOf(minimalStep).toExtend<TestStep>();
    expectTypeOf(minimalAttachment).toExtend<Attachment>();
    expectTypeOf(reportMetadata).toExtend<ReportMetadata>();

    expect(minimalTestCase.sourceLocation).toBeUndefined();
    expect(minimalTestCase.discovery).toBeUndefined();
    expect(minimalExecution.finishedAt).toBeUndefined();
    expect(minimalResult.finishedAt).toBeUndefined();
    expect(minimalAttempt.steps).toBeUndefined();
    expect(minimalAttachment.sizeBytes).toBeUndefined();
  });

  it('rejects invalid or incomplete model contracts at compile time', () => {
    const verifyCompileTimeErrors = (): readonly unknown[] => {
      // @ts-expect-error: TestCase requires language, framework, suiteHierarchy, and tags
      const missingFieldsCase: TestCase = {
        id: 'tc-invalid',
        title: 'broken',
        fullTitle: 'broken',
      };

      // @ts-expect-error: TestResult requires testCaseId, executionId, attempts, and retryCount
      const missingResultRefs: TestResult = {
        id: 'res-invalid',
        status: 'passed',
        durationMs: 10,
        startedAt: '2026-12-10T08:00:00.000Z',
      };

      // @ts-expect-error: TestStatus does not accept arbitrary unmapped strings
      const invalidStatus: TestStatus = 'flaky';

      return [missingFieldsCase, missingResultRefs, invalidStatus];
    };

    expect(verifyCompileTimeErrors).toBeTypeOf('function');
  });

  it('supports nested suite hierarchies', () => {
    const rootSuite: TestSuite = {
      id: 'suite-auth',
      title: 'Authentication',
      childSuiteIds: ['suite-auth-oauth'],
      testCaseIds: [],
      filePath: '/repo/tests/auth.spec.ts',
      relativeFilePath: 'tests/auth.spec.ts',
      framework: 'playwright',
      language: 'typescript',
    };

    const childSuite: TestSuite = {
      id: 'suite-auth-oauth',
      title: 'OAuth Login',
      fullTitle: 'Authentication > OAuth Login',
      parentSuiteId: 'suite-auth',
      childSuiteIds: [],
      testCaseIds: ['tc-oauth-success'],
      filePath: '/repo/tests/auth.spec.ts',
      relativeFilePath: 'tests/auth.spec.ts',
      framework: 'playwright',
      language: 'typescript',
    };

    expect(rootSuite.childSuiteIds).toContain(childSuite.id);
    expect(childSuite.parentSuiteId).toBe(rootSuite.id);
    expect(childSuite.testCaseIds).toEqual(['tc-oauth-success']);
  });

  it('supports nested test steps', () => {
    const childStep: TestStep = {
      id: 'step-fill-email',
      parentStepId: 'step-login-flow',
      title: 'Fill email input',
      category: 'pw:api',
      durationMs: 32,
      startedAt: '2026-12-10T08:00:01.010Z',
      finishedAt: '2026-12-10T08:00:01.042Z',
      status: 'passed',
      steps: [],
    };

    const parentStep: TestStep = {
      id: 'step-login-flow',
      title: 'Submit login credentials',
      category: 'test.step',
      durationMs: 150,
      startedAt: '2026-12-10T08:00:01.000Z',
      finishedAt: '2026-12-10T08:00:01.150Z',
      status: 'passed',
      steps: [childStep],
    };

    expect(parentStep.steps).toHaveLength(1);
    expect(parentStep.steps?.[0]?.parentStepId).toBe(parentStep.id);
  });

  it('preserves multiple retry attempts within a single TestResult', () => {
    const traceAttachment: Attachment = {
      id: 'att-trace-1',
      name: 'trace.zip',
      type: 'trace',
      contentType: 'application/zip',
      relativePath: 'traces/tc-checkout-attempt-1.zip',
      sizeBytes: 245760,
    };

    const failedAttempt: TestAttempt = {
      attemptNumber: 1,
      status: 'failed',
      durationMs: 4200,
      startedAt: '2026-12-10T08:01:00.000Z',
      finishedAt: '2026-12-10T08:01:04.200Z',
      errors: [
        {
          name: 'TimeoutError',
          message: 'Locator "#submit-order" was not visible within 4000ms',
        },
      ],
      attachments: [traceAttachment],
      workerIndex: 0,
    };

    const passedRetry: TestAttempt = {
      attemptNumber: 2,
      status: 'passed',
      durationMs: 1850,
      startedAt: '2026-12-10T08:01:05.000Z',
      finishedAt: '2026-12-10T08:01:06.850Z',
      errors: [],
      workerIndex: 0,
    };

    const result: TestResult = {
      id: 'res-checkout-chromium',
      testCaseId: 'tc-checkout',
      executionId: 'exec-101',
      projectName: 'chromium',
      browser: { name: 'chromium', version: '134.0.0', headless: true },
      status: 'passed',
      durationMs: 6050,
      startedAt: '2026-12-10T08:01:00.000Z',
      finishedAt: '2026-12-10T08:01:06.850Z',
      retryCount: 1,
      attempts: [failedAttempt, passedRetry],
    };

    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0]?.status).toBe('failed');
    expect(result.attempts[0]?.errors).toHaveLength(1);
    expect(result.attempts[0]?.attachments).toHaveLength(1);
    expect(result.attempts[1]?.status).toBe('passed');
    expect(result.attempts[1]?.errors).toEqual([]);
    expect(result.retryCount).toBe(1);
    expect(result.status).toBe('passed');
  });

  it('enforces TestAttempt ownership of errors, steps, and attachments over TestResult', () => {
    const verifyOwnershipContracts = (): readonly unknown[] => {
      const resultWithErrors: TestResult = {
        id: 'res-own-1',
        testCaseId: 'tc-1',
        executionId: 'exec-1',
        status: 'failed',
        durationMs: 100,
        startedAt: '2026-12-10T08:00:00.000Z',
        retryCount: 0,
        attempts: [],
        // @ts-expect-error: errors belong on TestAttempt, not duplicated on TestResult
        errors: [],
      };

      const resultWithSteps: TestResult = {
        id: 'res-own-2',
        testCaseId: 'tc-1',
        executionId: 'exec-1',
        status: 'passed',
        durationMs: 100,
        startedAt: '2026-12-10T08:00:00.000Z',
        retryCount: 0,
        attempts: [],
        // @ts-expect-error: steps belong on TestAttempt, not duplicated on TestResult
        steps: [],
      };

      const resultWithAttachments: TestResult = {
        id: 'res-own-3',
        testCaseId: 'tc-1',
        executionId: 'exec-1',
        status: 'passed',
        durationMs: 100,
        startedAt: '2026-12-10T08:00:00.000Z',
        retryCount: 0,
        attempts: [],
        // @ts-expect-error: attachments belong on TestAttempt, not duplicated on TestResult
        attachments: [],
      };

      return [resultWithErrors, resultWithSteps, resultWithAttachments];
    };

    expect(verifyOwnershipContracts).toBeTypeOf('function');
  });

  it('supports discovered-only tests and orphaned executed tests without current source files', () => {
    const discoveredOnlyCase: TestCase = {
      id: 'tc-discovered-only',
      stableId: 'stable-billing-refund',
      title: 'issues partial refund',
      fullTitle: 'Billing > issues partial refund',
      filePath: '/repo/tests/billing.spec.ts',
      relativeFilePath: 'tests/billing.spec.ts',
      language: 'typescript',
      framework: 'playwright',
      suiteHierarchy: ['Billing'],
      tags: ['@billing', '@smoke'],
      sourceLocation: { line: 42, column: 3 },
      discovery: {
        discoveredAt: '2026-12-10T07:55:00.000Z',
        sourceAvailable: true,
        discoverySource: 'static',
      },
    };

    const orphanedCase: TestCase = {
      id: 'tc-deleted-file',
      title: 'legacy checkout flow',
      fullTitle: 'Legacy > legacy checkout flow',
      language: 'typescript',
      framework: 'playwright',
      suiteHierarchy: ['Legacy'],
      tags: [],
      discovery: {
        sourceAvailable: false,
        discoverySource: 'execution',
      },
    };

    expect(discoveredOnlyCase.discovery?.sourceAvailable).toBe(true);
    expect(orphanedCase.filePath).toBeUndefined();
    expect(orphanedCase.sourceLocation).toBeUndefined();
    expect(orphanedCase.discovery?.sourceAvailable).toBe(false);
  });

  it('associates one TestCase with results across multiple executions and projects', () => {
    const sharedCase: TestCase = {
      id: 'tc-login',
      stableId: 'auth-login-valid',
      title: 'logs in with valid credentials',
      fullTitle: 'Auth > logs in with valid credentials',
      relativeFilePath: 'tests/auth.spec.ts',
      language: 'typescript',
      framework: 'playwright',
      suiteHierarchy: ['Auth'],
      tags: ['@auth'],
    };

    const exec1ChromiumResult: TestResult = {
      id: 'res-exec1-chromium',
      testCaseId: sharedCase.id,
      executionId: 'exec-1',
      projectName: 'chromium',
      browser: { name: 'chromium', version: '134.0.0' },
      status: 'passed',
      durationMs: 920,
      startedAt: '2026-12-10T08:00:00.000Z',
      retryCount: 0,
      attempts: [
        {
          attemptNumber: 1,
          status: 'passed',
          durationMs: 920,
          startedAt: '2026-12-10T08:00:00.000Z',
        },
      ],
    };

    const exec2FirefoxResult: TestResult = {
      id: 'res-exec2-firefox',
      testCaseId: sharedCase.id,
      executionId: 'exec-2',
      projectName: 'firefox',
      browser: { name: 'firefox', version: '136.0' },
      status: 'timedOut',
      durationMs: 30000,
      startedAt: '2026-12-10T12:00:00.000Z',
      retryCount: 0,
      attempts: [
        {
          attemptNumber: 1,
          status: 'timedOut',
          durationMs: 30000,
          startedAt: '2026-12-10T12:00:00.000Z',
        },
      ],
    };

    expect(exec1ChromiumResult.testCaseId).toBe(sharedCase.id);
    expect(exec2FirefoxResult.testCaseId).toBe(sharedCase.id);
    expect(exec1ChromiumResult.executionId).not.toBe(exec2FirefoxResult.executionId);
  });

  it('represents heterogeneous frameworks and languages without modifying core interfaces', () => {
    const pytestCase: TestCase = {
      id: 'tc-pytest-health',
      title: 'test_healthcheck_returns_200',
      fullTitle: 'tests/api/test_health.py::test_healthcheck_returns_200',
      relativeFilePath: 'tests/api/test_health.py',
      language: 'python',
      framework: 'pytest',
      suiteHierarchy: ['tests/api/test_health.py'],
      tags: ['smoke', 'api'],
    };

    const pytestExecution: TestExecution = {
      id: 'exec-pytest-1',
      projectName: 'payments-api',
      reportTitle: 'API Suite',
      startedAt: '2026-12-10T09:00:00.000Z',
      finishedAt: '2026-12-10T09:00:12.000Z',
      durationMs: 12000,
      operatingSystem: { platform: 'linux', name: 'Ubuntu', release: '24.04', arch: 'x64' },
      runtime: { name: 'python', version: '3.12.4' },
      framework: { id: 'pytest', name: 'pytest', version: '8.3.2' },
      resultIds: ['res-pytest-1'],
    };

    const pytestResult: TestResult = {
      id: 'res-pytest-1',
      testCaseId: pytestCase.id,
      executionId: pytestExecution.id,
      status: 'expectedFailure',
      rawStatus: 'xfail',
      durationMs: 85,
      startedAt: '2026-12-10T09:00:01.000Z',
      retryCount: 0,
      attempts: [
        {
          attemptNumber: 1,
          status: 'expectedFailure',
          rawStatus: 'xfail',
          durationMs: 85,
          startedAt: '2026-12-10T09:00:01.000Z',
          attachments: [
            {
              id: 'att-api-req',
              name: 'health-request.json',
              type: 'api-request',
              contentType: 'application/json',
              relativePath: 'attachments/health-request.json',
            },
            {
              id: 'att-api-res',
              name: 'health-response.json',
              type: 'api-response',
              contentType: 'application/json',
              relativePath: 'attachments/health-response.json',
            },
          ],
        },
      ],
    };

    const junitCase: TestCase = {
      id: 'tc-junit-order',
      title: 'createsOrderSuccessfully',
      fullTitle: 'com.acme.OrderServiceTest#createsOrderSuccessfully',
      relativeFilePath: 'src/test/java/com/acme/OrderServiceTest.java',
      language: 'java',
      framework: 'junit',
      suiteHierarchy: ['com.acme', 'OrderServiceTest'],
      tags: ['integration'],
    };

    expect(pytestExecution.browser).toBeUndefined();
    expect(pytestResult.rawStatus).toBe('xfail');
    expect(junitCase.framework).toBe('junit');
    expect(junitCase.language).toBe('java');
  });
});
