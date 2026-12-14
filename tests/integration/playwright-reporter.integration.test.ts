import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import type { PlaywrightExecutionDataset } from '../../src/playwright.js';

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
// The reporter as Playwright loads it: `reportwright/playwright`, CommonJS and ESM builds.
const DIST_CJS_PATH = path.join(REPO_ROOT, 'dist', 'playwright.cjs');
const DIST_ESM_PATH = path.join(REPO_ROOT, 'dist', 'playwright.js');
const PLAYWRIGHT_CLI_PATH = require.resolve('@playwright/test/cli');
const PLAYWRIGHT_TEST_URL = pathToFileURL(require.resolve('@playwright/test')).href;

describe('Playwright Test runner integration', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('collects a complete dataset from a real Playwright Test CLI run using the built reporter', () => {
    expect(fs.existsSync(DIST_CJS_PATH)).toBe(true);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-pw-e2e-'));
    tempDirs.push(tmpRoot);

    const testsDir = path.join(tmpRoot, 'tests');
    const markerFile = path.join(tmpRoot, 'retry-marker.txt');
    const attachmentFile = path.join(tmpRoot, 'sample-log.txt');
    const outputDatasetFile = path.join(tmpRoot, 'dataset.json');
    fs.mkdirSync(testsDir, { recursive: true });
    fs.writeFileSync(attachmentFile, 'playwright attachment file content', 'utf8');

    const specContent = `
import fs from 'node:fs';
import pw from ${JSON.stringify(PLAYWRIGHT_TEST_URL)};
const { expect, test } = pw;

test.describe('Auth', () => {
  test.describe('Login', () => {
    test('authenticates with nested steps @smoke', async ({}, testInfo) => {
      await test.step('Prepare credentials', async () => {
        await test.step('Validate username format', async () => {
          expect('qa@example.com').toContain('@');
        });
      });

      await testInfo.attach('run-log', {
        path: ${JSON.stringify(attachmentFile)},
        contentType: 'text/plain',
      });

      await testInfo.attach('inline-json', {
        body: Buffer.from(JSON.stringify({ ok: true })),
        contentType: 'application/json',
      });
    });

    test('recovers on retry', async ({}, testInfo) => {
      const projectMarker = ${JSON.stringify(markerFile)} + '.' + testInfo.project.name;
      if (!fs.existsSync(projectMarker)) {
        fs.writeFileSync(projectMarker, 'failed-once', 'utf8');
        await testInfo.attach('retry-failure-note', {
          body: Buffer.from('first attempt failed'),
          contentType: 'text/plain',
        });
        expect(1).toBe(2);
      }
      expect(1).toBe(1);
    });

    test.skip('skips deprecated login flow', async () => {
      expect(true).toBe(false);
    });

    // In-body \`test.fail()\`: \`test.fail(title, body)\` needs Playwright 1.42, the CI minimum is 1.40.
    test('tracks known failing scenario', async () => {
      test.fail();
      expect('actual').toBe('expected');
    });
  });
});
`;
    fs.writeFileSync(path.join(testsDir, 'auth.spec.mjs'), specContent, 'utf8');

    const configContent = `
import fs from 'node:fs';

export default {
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  retries: 1,
  workers: 1,
  projects: [
    { name: 'alpha', use: { browserName: 'chromium', headless: true } },
    { name: 'beta', use: { browserName: 'firefox', headless: true } },
  ],
  reporter: [
    [
      ${JSON.stringify(DIST_CJS_PATH)},
      {
        title: 'Real Playwright Integration',
        projectName: 'rw-integration',
        onComplete: (dataset) => {
          fs.writeFileSync(${JSON.stringify(outputDatasetFile)}, JSON.stringify(dataset, null, 2), 'utf8');
        },
      },
    ],
  ],
};
`;
    fs.writeFileSync(path.join(tmpRoot, 'playwright.config.mjs'), configContent, 'utf8');

    const runResult = spawnSync(process.execPath, [PLAYWRIGHT_CLI_PATH, 'test'], {
      cwd: tmpRoot,
      encoding: 'utf8',
      timeout: 30000,
    });

    expect(runResult.error).toBeUndefined();
    expect(
      runResult.status,
      `Playwright stderr:\n${runResult.stderr}\nstdout:\n${runResult.stdout}`,
    ).toBe(0);
    expect(fs.existsSync(outputDatasetFile)).toBe(true);

    const dataset = JSON.parse(
      fs.readFileSync(outputDatasetFile, 'utf8'),
    ) as PlaywrightExecutionDataset;

    expect(dataset.executionStatus).toBe('passed');
    expect(dataset.metadata.reportTitle).toBe('Real Playwright Integration');
    expect(dataset.metadata.projectName).toBe('rw-integration');
    expect(dataset.execution.projects).toEqual(['alpha', 'beta']);
    expect(dataset.execution.framework.id).toBe('playwright');

    // 4 logical TestCases deduplicated across 2 projects (alpha + beta)
    expect(dataset.testCases).toHaveLength(4);
    // 8 TestResults (4 tests x 2 projects)
    expect(dataset.results).toHaveLength(8);

    const authCase = dataset.testCases.find((tc) =>
      tc.title.includes('authenticates with nested steps'),
    );
    expect(authCase).toBeDefined();
    expect(authCase?.suiteHierarchy).toEqual(['Auth', 'Login']);
    expect(authCase?.tags).toContain('@smoke');
    expect(authCase?.relativeFilePath).toBe('auth.spec.mjs');

    const authAlphaResult = dataset.results.find(
      (r) => r.testCaseId === authCase?.id && r.projectName === 'alpha',
    );
    expect(authAlphaResult?.status).toBe('passed');
    expect(authAlphaResult?.browser?.name).toBe('chromium');
    expect(authAlphaResult?.attempts).toHaveLength(1);
    const prepareStep = authAlphaResult?.attempts[0]?.steps?.find(
      (s) => s.title === 'Prepare credentials',
    );
    expect(prepareStep?.steps?.some((s) => s.title === 'Validate username format')).toBe(true);
    expect(authAlphaResult?.attempts[0]?.attachments?.some((a) => a.name === 'run-log')).toBe(true);
    expect(authAlphaResult?.attempts[0]?.attachments?.some((a) => a.name === 'inline-json')).toBe(
      true,
    );

    const flakyCase = dataset.testCases.find((tc) => tc.title === 'recovers on retry');
    const flakyAlphaResult = dataset.results.find(
      (r) => r.testCaseId === flakyCase?.id && r.projectName === 'alpha',
    );
    expect(flakyAlphaResult?.status).toBe('passed');
    expect(flakyAlphaResult?.retryCount).toBe(1);
    expect(flakyAlphaResult?.attempts).toHaveLength(2);
    expect(flakyAlphaResult?.attempts[0]?.status).toBe('failed');
    expect(flakyAlphaResult?.attempts[0]?.errors?.length).toBeGreaterThan(0);
    expect(
      flakyAlphaResult?.attempts[0]?.attachments?.some((a) => a.name === 'retry-failure-note'),
    ).toBe(true);
    expect(flakyAlphaResult?.attempts[1]?.status).toBe('passed');

    const skippedCase = dataset.testCases.find((tc) => tc.title === 'skips deprecated login flow');
    const skippedBetaResult = dataset.results.find(
      (r) => r.testCaseId === skippedCase?.id && r.projectName === 'beta',
    );
    expect(skippedBetaResult?.status).toBe('skipped');

    const expectedFailCase = dataset.testCases.find(
      (tc) => tc.title === 'tracks known failing scenario',
    );
    const expectedFailResult = dataset.results.find(
      (r) => r.testCaseId === expectedFailCase?.id && r.projectName === 'alpha',
    );
    expect(expectedFailResult?.status).toBe('expectedFailure');
  }, 30000);

  it('loads and executes cleanly when configured via the built ESM entry point', () => {
    expect(fs.existsSync(DIST_ESM_PATH)).toBe(true);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-pw-esm-'));
    tempDirs.push(tmpRoot);

    const testsDir = path.join(tmpRoot, 'tests');
    const outputDatasetFile = path.join(tmpRoot, 'esm-dataset.json');
    fs.mkdirSync(testsDir, { recursive: true });

    fs.writeFileSync(
      path.join(testsDir, 'smoke.spec.mjs'),
      `
import pw from ${JSON.stringify(PLAYWRIGHT_TEST_URL)};
const { expect, test } = pw;

test('esm reporter smoke', async () => {
  expect(2 + 2).toBe(4);
});
`,
      'utf8',
    );

    fs.writeFileSync(
      path.join(tmpRoot, 'playwright.config.mjs'),
      `
import fs from 'node:fs';

export default {
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  workers: 1,
  reporter: [
    [
      ${JSON.stringify(DIST_ESM_PATH)},
      {
        title: 'ESM Reporter Check',
        projectName: 'esm-suite',
        onComplete: (dataset) => {
          fs.writeFileSync(${JSON.stringify(outputDatasetFile)}, JSON.stringify(dataset), 'utf8');
        },
      },
    ],
  ],
};
`,
      'utf8',
    );

    const runResult = spawnSync(process.execPath, [PLAYWRIGHT_CLI_PATH, 'test'], {
      cwd: tmpRoot,
      encoding: 'utf8',
      timeout: 30000,
    });

    expect(runResult.error).toBeUndefined();
    expect(
      runResult.status,
      `Playwright stderr:\n${runResult.stderr}\nstdout:\n${runResult.stdout}`,
    ).toBe(0);

    const dataset = JSON.parse(
      fs.readFileSync(outputDatasetFile, 'utf8'),
    ) as PlaywrightExecutionDataset;

    expect(dataset.executionStatus).toBe('passed');
    expect(dataset.testCases).toHaveLength(1);
    expect(dataset.results).toHaveLength(1);
    expect(dataset.results[0]?.status).toBe('passed');
  }, 30000);
  it('captures failures, timeouts, and step errors from a real failing run', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-pw-fail-'));
    tempDirs.push(tmpRoot);
    const outputDatasetFile = path.join(tmpRoot, 'dataset.json');
    fs.mkdirSync(path.join(tmpRoot, 'tests'), { recursive: true });

    fs.writeFileSync(
      path.join(tmpRoot, 'tests', 'failing.spec.mjs'),
      `
import pw from ${JSON.stringify(PLAYWRIGHT_TEST_URL)};
const { expect, test } = pw;

test('always fails inside a step', async () => {
  await test.step('Check total', async () => {
    expect(1).toBe(2);
  });
});

test('times out', async () => {
  test.setTimeout(300);
  await new Promise((resolve) => setTimeout(resolve, 5000));
});
`,
      'utf8',
    );

    fs.writeFileSync(
      path.join(tmpRoot, 'playwright.config.mjs'),
      `
import fs from 'node:fs';

export default {
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  retries: 1,
  workers: 1,
  reporter: [
    [
      ${JSON.stringify(DIST_CJS_PATH)},
      {
        attachments: { enabled: false },
        onComplete: (dataset) => {
          fs.writeFileSync(${JSON.stringify(outputDatasetFile)}, JSON.stringify(dataset), 'utf8');
        },
      },
    ],
  ],
};
`,
      'utf8',
    );

    const runResult = spawnSync(process.execPath, [PLAYWRIGHT_CLI_PATH, 'test'], {
      cwd: tmpRoot,
      encoding: 'utf8',
      timeout: 30000,
    });
    expect(runResult.status, `stderr:\n${runResult.stderr}\nstdout:\n${runResult.stdout}`).toBe(1);

    const dataset = JSON.parse(
      fs.readFileSync(outputDatasetFile, 'utf8'),
    ) as PlaywrightExecutionDataset;
    expect(dataset.executionStatus).toBe('failed');

    const byTitle = (title: string) => {
      const testCase = dataset.testCases.find((tc) => tc.title === title);
      return dataset.results.find((r) => r.testCaseId === testCase?.id);
    };

    const failing = byTitle('always fails inside a step');
    expect(failing?.status).toBe('failed');
    expect(failing?.attempts.map((a) => a.status)).toEqual(['failed', 'failed']);
    for (const attempt of failing?.attempts ?? []) {
      expect(attempt.attachments).toBeUndefined();
      const error = attempt.errors?.[0];
      expect(error?.stack).toBeDefined();
      expect(error?.location?.filePath).toBe('failing.spec.mjs');
      expect(error?.expected).toBe('2');
      expect(error?.actual).toBe('1');
      const step = attempt.steps?.find((s) => s.title === 'Check total');
      expect(step?.status).toBe('failed');
      expect(step?.category).toBe('test.step');
    }

    const timedOut = byTitle('times out');
    expect(timedOut?.status).toBe('timedOut');
    expect(timedOut?.retryCount).toBe(1);
    expect(timedOut?.attempts[0]?.metadata?.timeoutMs).toBe(300);
    expect(timedOut?.attempts[0]?.errors?.[0]?.message).toContain('300ms');
  }, 30000);
});
