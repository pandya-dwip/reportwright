import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseReportDocument, type ReportDocument, type TestCase } from '../../src/index.js';
import { DIST_PLAYWRIGHT_CJS_PATH } from '../helpers/sample-playwright-project.js';
import { createTempProject, removeTempProject } from '../helpers/temp-project.js';

/**
 * Runs the built reporter under whichever `@playwright/test` is installed. CI's compatibility job
 * installs the minimum supported version (1.40.0) and runs this file, so everything here sticks to
 * APIs that 1.40 has, and asserts only what holds on every version from 1.40 to the current one.
 * Members newer than 1.40 (`TestCase.tags`, `Suite.type`, `TestResult.annotations`, ...) are
 * absent on old versions; the reporter must fall back without crashing or changing test identity.
 */
const require = createRequire(import.meta.url);
const PLAYWRIGHT_CLI_PATH = require.resolve('@playwright/test/cli');
const PLAYWRIGHT_PACKAGE_JSON = require.resolve('@playwright/test/package.json');
const PLAYWRIGHT_VERSION = (
  JSON.parse(fs.readFileSync(PLAYWRIGHT_PACKAGE_JSON, 'utf8')) as { version: string }
).version;

// CommonJS on purpose: Playwright 1.41-1.52 can hang loading ESM configs on newer Node versions
// (an upstream loader issue, unrelated to the reporter); CommonJS loads on every version.
const FILES = {
  'playwright.config.js': `module.exports = {
  testDir: './tests',
  retries: 1,
  workers: 1,
  projects: [{ name: 'alpha' }, { name: 'beta' }],
  reporter: [[${JSON.stringify(DIST_PLAYWRIGHT_CJS_PATH)}, { title: 'Compatibility run' }]],
};
`,
  'tests/checkout.spec.js': `const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
test.describe('Checkout @suite', () => {
  test.describe('Payment', () => {
    test('pays by card @smoke @smoke @fast-path', async () => {
      test.info().annotations.push({ type: 'issue', description: 'RW-101' });
      await test.step('Fill card', async () => {
        await test.step('Validate number', async () => {
          expect('4242').toHaveLength(4);
        });
      });
    });
    test('recovers on retry', async () => {
      const marker = path.join(__dirname, '..', 'retry-marker-' + test.info().project.name);
      if (!fs.existsSync(marker)) {
        fs.writeFileSync(marker, 'first attempt failed');
        expect(1, 'gateway warm-up').toBe(2);
      }
    });
  });
  test.skip('refunds a payment', async () => {});
});
test('loads without a describe block', async () => {
  expect(true).toBe(true);
});
`,
};

let workDir: string;
let report: ReportDocument;
let run: SpawnSyncReturns<string>;

function byTitle(title: string): TestCase {
  const found = report.dataset.testCases.find((testCase) => testCase.title === title);
  if (found === undefined) {
    throw new Error(`No test case titled "${title}"`);
  }
  return found;
}

function resultsFor(title: string) {
  const { id } = byTitle(title);
  return report.dataset.results.filter((result) => result.testCaseId === id);
}

describe(`Playwright ${PLAYWRIGHT_VERSION} compatibility`, () => {
  beforeAll(() => {
    workDir = createTempProject(FILES);
    // The temp project lives outside the repo: link the installed @playwright/test so imports resolve.
    fs.mkdirSync(path.join(workDir, 'node_modules', '@playwright'), { recursive: true });
    fs.symlinkSync(
      path.dirname(PLAYWRIGHT_PACKAGE_JSON),
      path.join(workDir, 'node_modules', '@playwright', 'test'),
      'junction',
    );
    run = spawnSync(process.execPath, [PLAYWRIGHT_CLI_PATH, 'test'], {
      cwd: workDir,
      encoding: 'utf8',
      timeout: 120_000,
    });
    const reportJson = path.join(workDir, 'reportwright-report', 'data', 'report.json');
    if (fs.existsSync(reportJson)) {
      report = parseReportDocument(fs.readFileSync(reportJson, 'utf8'));
    }
  }, 180_000);

  afterAll(() => {
    removeTempProject(workDir);
  });

  it('completes the run and writes a report without reporter errors', () => {
    const output = `stdout:\n${run.stdout}\nstderr:\n${run.stderr}`;
    expect(run.status, output).toBe(0);
    expect(run.stderr, output).not.toMatch(/TypeError|ReportWright:/);
    expect(report, output).toBeDefined();
    expect(report.dataset.diagnostics ?? []).toEqual([]);
  });

  it('records the Playwright version that actually ran', () => {
    expect(report.dataset.executions[0]?.framework).toMatchObject({
      id: 'playwright',
      version: PLAYWRIGHT_VERSION,
    });
    expect(report.dataset.executions[0]?.projects).toEqual(['alpha', 'beta']);
  });

  it('keeps one identity per test, matching static discovery', () => {
    expect(report.dataset.testCases.map((testCase) => testCase.fullTitle).sort()).toEqual([
      'Checkout @suite > Payment > pays by card @smoke @smoke @fast-path',
      'Checkout @suite > Payment > recovers on retry',
      'Checkout @suite > refunds a payment',
      'loads without a describe block',
    ]);
    // A test whose executed and discovered IDs differ would appear twice, once per source.
    for (const testCase of report.dataset.testCases) {
      expect(testCase.discovery?.discoverySource, testCase.fullTitle).toBe('hybrid');
    }
    expect(report.dataset.results).toHaveLength(8);
  });

  it('derives the describe hierarchy and title tags', () => {
    const paid = byTitle('pays by card @smoke @smoke @fast-path');
    expect(paid.suiteHierarchy).toEqual(['Checkout @suite', 'Payment']);
    expect(paid.tags).toEqual(['@suite', '@smoke', '@fast-path']);
    expect(byTitle('refunds a payment').tags).toEqual(['@suite']);
    expect(byTitle('loads without a describe block').tags).toEqual([]);
    expect(byTitle('loads without a describe block').suiteHierarchy).toEqual([]);
  });

  it('maps static and runtime annotations', () => {
    expect(byTitle('refunds a payment').metadata?.annotations).toEqual([{ type: 'skip' }]);
    expect(byTitle('loads without a describe block').metadata).toBeUndefined();
    // Runtime annotations come from `TestResult.annotations` (1.52+), else `TestCase.annotations`.
    for (const result of resultsFor('pays by card @smoke @smoke @fast-path')) {
      expect(result.attempts[0]?.metadata?.annotations).toEqual([
        { type: 'issue', description: 'RW-101' },
      ]);
    }
    for (const result of resultsFor('loads without a describe block')) {
      expect(result.attempts[0]?.metadata?.annotations).toBeUndefined();
    }
  });

  it('maps steps, retries, and skips', () => {
    for (const result of resultsFor('pays by card @smoke @smoke @fast-path')) {
      expect(result.status).toBe('passed');
      const fill = result.attempts[0]?.steps?.find((step) => step.title === 'Fill card');
      expect(fill?.steps?.map((step) => step.title)).toContain('Validate number');
    }
    for (const result of resultsFor('recovers on retry')) {
      expect(result.status).toBe('passed');
      expect(result.attempts.map((attempt) => attempt.status)).toEqual(['failed', 'passed']);
      expect(result.attempts[0]?.errors?.[0]?.message).toContain('gateway warm-up');
    }
    expect(resultsFor('refunds a payment').map((result) => result.status)).toEqual([
      'skipped',
      'skipped',
    ]);
  });
});
