import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type * as ReportWright from '../../src/index.js';
import { parseReportDocument, type ReportDocument, type TestCase } from '../../src/index.js';
import {
  DIST_CJS_PATH,
  DIST_PLAYWRIGHT_CJS_PATH,
  REPO_ROOT,
} from '../helpers/sample-playwright-project.js';
import { createTempProject, removeTempProject } from '../helpers/temp-project.js';

const require = createRequire(import.meta.url);
const PLAYWRIGHT_CLI_PATH = require.resolve('@playwright/test/cli');
const PLAYWRIGHT_PACKAGE_DIR = path.dirname(require.resolve('@playwright/test/package.json'));

/** Set RW_DOCS_SCREENSHOTS=1 to refresh the docs screenshots from this run. */
const SCREENSHOT_DIR =
  process.env.RW_DOCS_SCREENSHOTS === '1' ? path.join(REPO_ROOT, 'docs', 'images') : undefined;

/**
 * A project where static discovery and execution disagree on purpose:
 * - `@wip` tests are removed by `grepInvert`, `drafts/` by `testIgnore`, `legacy/*.test.mjs` by `testMatch`;
 * - `drafts/broken.spec.mjs` does not parse; `api/test_health.py` is an unsupported language;
 * - `cart/checkout.spec.mjs` declares two tests in a loop, which execute but cannot be discovered statically.
 */
const FILES = {
  'playwright.config.mjs': `
export default {
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  testIgnore: '**/drafts/**',
  grepInvert: /@wip/,
  retries: 1,
  workers: 2,
  projects: [{ name: 'chromium', use: { browserName: 'chromium', headless: true } }],
  reporter: [[${JSON.stringify(DIST_PLAYWRIGHT_CJS_PATH)}, { title: 'Discovery sample' }]],
};
`,
  'tests/auth/login.spec.mjs': `import { test, expect } from '@playwright/test';

test.describe('Auth', () => {
  test.describe('Login', () => {
    test('accepts valid credentials @smoke', async () => {
      expect(1 + 1).toBe(2);
    });

    test('rejects an expired password', async () => {
      expect('expired', 'password policy').toBe('valid');
    });

    test.skip('supports single sign-on', async () => {});

    test('remembers the device @wip', async () => {});
  });
});
`,
  'tests/cart/checkout.spec.mjs': `import fs from 'node:fs';
import { test as base, expect } from '@playwright/test';

const test = base.extend({});

test.describe('Cart', () => {
  test.describe('Checkout', () => {
    test('recovers on retry', async () => {
      const marker = new URL('../../retry-marker', import.meta.url);
      if (!fs.existsSync(marker)) {
        fs.writeFileSync(marker, 'first attempt failed');
        expect(1, 'payment gateway warm-up').toBe(2);
      }
    });

    test.fixme('applies gift cards', async () => {});
  });
});

for (const currency of ['EUR', 'USD']) {
  test(\`charges in \${currency}\`, async () => {});
}
`,
  'tests/legacy/orders.test.mjs': `import { test } from '@playwright/test';

test('lists past orders', async () => {});
`,
  'tests/drafts/search.spec.mjs': `import { test } from '@playwright/test';

test.describe('Search', () => {
  test('finds products by name', async () => {});
});
`,
  'tests/drafts/broken.spec.mjs': `import { test } from '@playwright/test';

test('is not finished yet', async () => {
`,
  'tests/api/test_health.py': `def test_health():\n    assert True\n`,
  'tests/support/helpers.mjs': `export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));\n`,
};

let workDir: string;
let reportUrl: string;
let report: ReportDocument;
let browser: Browser;

function byTitle(title: string): TestCase {
  const found = report.dataset.testCases.find((testCase) => testCase.title === title);
  if (found === undefined) {
    throw new Error(`No test case titled "${title}"`);
  }
  return found;
}

async function openPage(hash: string): Promise<Page & { problems: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      problems.push(`console ${message.type()}: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('request', (request) => {
    if (!request.url().startsWith('file:')) {
      problems.push(`network request: ${request.url()}`);
    }
  });
  await page.goto(`${reportUrl}${hash}`);
  await page.locator('.rw-page').first().waitFor();
  return Object.assign(page, { problems });
}

describe('static discovery merged with a real Playwright run', () => {
  beforeAll(async () => {
    workDir = createTempProject(FILES);
    // The temp project lives outside the repo: link the repo's @playwright/test so imports resolve.
    fs.mkdirSync(path.join(workDir, 'node_modules', '@playwright'), { recursive: true });
    fs.symlinkSync(
      PLAYWRIGHT_PACKAGE_DIR,
      path.join(workDir, 'node_modules', '@playwright', 'test'),
      'junction',
    );
    const run = spawnSync(process.execPath, [PLAYWRIGHT_CLI_PATH, 'test'], {
      cwd: workDir,
      encoding: 'utf8',
      timeout: 120_000,
    });
    // One test fails on purpose.
    expect(run.status, `stdout:\n${run.stdout}\nstderr:\n${run.stderr}`).toBe(1);
    const outputDir = path.join(workDir, 'reportwright-report');
    reportUrl = pathToFileURL(path.join(outputDir, 'index.html')).href;
    report = parseReportDocument(
      fs.readFileSync(path.join(outputDir, 'data', 'report.json'), 'utf8'),
    );
    browser = await chromium.launch();
  }, 180_000);

  afterAll(async () => {
    await browser.close();
    removeTempProject(workDir);
  });

  it('lists every statically discoverable test next to the real results', () => {
    const { dataset, summary } = report;
    expect(dataset.testCases.map((testCase) => testCase.fullTitle).sort()).toEqual([
      'Auth > Login > accepts valid credentials @smoke',
      'Auth > Login > rejects an expired password',
      'Auth > Login > remembers the device @wip',
      'Auth > Login > supports single sign-on',
      'Cart > Checkout > applies gift cards',
      'Cart > Checkout > recovers on retry',
      'Search > finds products by name',
      'charges in EUR',
      'charges in USD',
      'lists past orders',
    ]);
    expect(summary.results.counts).toMatchObject({ passed: 4, failed: 1, skipped: 2 });
    expect(summary.results.flaky).toBe(1);
    expect(summary.discovery).toEqual({
      discovered: 8,
      executed: 5,
      unexecuted: 3,
      coverage: 5 / 8,
      executedNotDiscovered: 2,
    });
  });

  it('distinguishes discovered, executed, and unexecuted tests', () => {
    const source = (title: string): string | undefined => byTitle(title).discovery?.discoverySource;
    expect(source('accepts valid credentials @smoke')).toBe('hybrid');
    expect(source('supports single sign-on')).toBe('hybrid');
    expect(source('remembers the device @wip')).toBe('static'); // grepInvert
    expect(source('lists past orders')).toBe('static'); // outside testMatch
    expect(source('finds products by name')).toBe('static'); // testIgnore
    expect(byTitle('charges in EUR').discovery?.discoverySource).not.toBe('static');

    const resultsFor = (title: string) =>
      report.dataset.results.filter((result) => result.testCaseId === byTitle(title).id);
    expect(resultsFor('remembers the device @wip')).toEqual([]);
    expect(resultsFor('lists past orders')).toEqual([]);
    // Retries survive the merge.
    expect(resultsFor('rejects an expired password')[0]?.attempts).toHaveLength(2);
    const retried = resultsFor('recovers on retry')[0];
    expect(retried?.attempts.map((attempt) => attempt.status)).toEqual(['failed', 'passed']);
    expect(byTitle('applies gift cards').discovery?.metadata?.modifiers).toEqual(['fixme']);
  });

  it('gives discovered and executed tests the same identity and location', async () => {
    const { discoverTests } = (await import(
      pathToFileURL(DIST_CJS_PATH).href
    )) as typeof ReportWright;
    const standalone = await discoverTests({
      baseDir: path.join(workDir, 'tests'),
      discovery: { frameworks: ['playwright'] },
    });
    const executed = new Map(report.dataset.testCases.map((testCase) => [testCase.id, testCase]));
    for (const testCase of standalone.testCases) {
      const merged = executed.get(testCase.id);
      expect(merged, testCase.fullTitle).toBeDefined();
      expect(merged?.fullTitle).toBe(testCase.fullTitle);
      expect(merged?.relativeFilePath).toBe(testCase.relativeFilePath);
      // For executed tests the location comes from Playwright; it must agree with the parser.
      expect(merged?.sourceLocation?.line, testCase.fullTitle).toBe(testCase.sourceLocation?.line);
      expect(merged?.sourceLocation?.column, testCase.fullTitle).toBe(
        testCase.sourceLocation?.column,
      );
    }
    const login = byTitle('accepts valid credentials @smoke');
    expect(login.relativeFilePath).toBe('auth/login.spec.mjs');
    expect(login.tags).toEqual(['@smoke']);
    const searchSuites = report.dataset.suites.filter(
      (suite) => suite.relativeFilePath === 'drafts/search.spec.mjs',
    );
    expect(searchSuites.map((suite) => suite.title)).toEqual(['drafts/search.spec.mjs', 'Search']);
  });

  it('reports scan counts and diagnostics for broken, dynamic, and unsupported files', () => {
    const run = report.dataset.discovery;
    expect(run?.rootDir).toBe('tests');
    expect(run?.summary).toMatchObject({
      filesWithTests: 4,
      filesWithParseErrors: 1,
      filesUnsupported: 1,
      testsDiscovered: 8,
    });
    const codes = run?.diagnostics.map((item) => `${item.code} ${item.relativeFilePath ?? ''}`);
    expect(codes).toEqual(
      expect.arrayContaining([
        'PARSE_ERROR drafts/broken.spec.mjs',
        'DYNAMIC_DECLARATION cart/checkout.spec.mjs',
        expect.stringMatching(/^UNSUPPORTED_LANGUAGE/),
      ]),
    );
    expect(codes?.some((code) => code.startsWith('IDENTITY_CONFLICT'))).toBe(false);
  });

  it('filters by discovery state on the Test Cases page', async () => {
    const page = await openPage('#/tests');
    const rows = page.locator('.rw-table-tests tbody tr');
    expect(await rows.count()).toBe(10);
    const filter = page.getByLabel('Filter by discovery');

    await filter.selectOption('unexecuted');
    await expect.poll(() => rows.count()).toBe(3);
    expect(await rows.allTextContents()).toEqual([
      expect.stringContaining('remembers the device'),
      expect.stringContaining('finds products by name'),
      expect.stringContaining('lists past orders'),
    ]);
    expect(page.url()).toContain('discovery=unexecuted');

    await filter.selectOption('notDiscovered');
    await expect.poll(() => rows.count()).toBe(2);
    expect((await rows.allTextContents()).join()).toContain('Not discovered');

    await filter.selectOption('discovered');
    await expect.poll(() => rows.count()).toBe(8);
    await filter.selectOption('');
    await expect.poll(() => rows.count()).toBe(10);
    if (SCREENSHOT_DIR !== undefined) {
      await page.setViewportSize({ width: 1360, height: 1180 });
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'report-test-discovery.png') });
    }
    expect(page.problems).toEqual([]);
    await page.close();
  });

  it('explains why a discovered-only test has no result', async () => {
    const page = await openPage(`#/test/${byTitle('lists past orders').id}`);
    const text = await page.locator('.rw-page').textContent();
    expect(text).toContain('Found in source by static discovery; not executed in this report');
    expect(text).toContain('It is not counted as passed, failed, or skipped.');
    expect(page.problems).toEqual([]);
    await page.close();
  });

  it('shows discovery coverage on the overview and the scan in settings', async () => {
    const overview = await openPage('');
    const overviewText = await overview.locator('.rw-page').textContent();
    expect(overviewText).toContain('Discovery coverage');
    expect(overviewText).toContain('62.5%');
    expect(overviewText).toContain('5 of 8 discovered tests executed');
    await overview.getByRole('link', { name: '3 not executed' }).click();
    await expect.poll(() => overview.locator('.rw-table-tests tbody tr').count()).toBe(3);
    expect(overview.problems).toEqual([]);
    await overview.close();

    const settings = await openPage('#/settings');
    const section = settings.locator('.rw-card', { hasText: 'Test discovery' });
    await section.locator('summary', { hasText: 'Discovery diagnostics' }).click();
    await section.locator('.rw-diagnostics').waitFor();
    const sectionText = (await section.textContent()) ?? '';
    expect(sectionText).toContain('PARSE_ERROR');
    expect(sectionText).toContain('drafts/broken.spec.mjs');
    expect(sectionText).not.toContain(workDir);
    expect(settings.problems).toEqual([]);
    await settings.close();
  });
});
