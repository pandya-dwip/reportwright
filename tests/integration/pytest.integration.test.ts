import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type * as ReportWright from '../../src/index.js';
import type { ReportDataset, TestCase } from '../../src/index.js';
import { DIST_CJS_PATH, REPO_ROOT } from '../helpers/sample-playwright-project.js';
import { createTempProject, removeTempProject } from '../helpers/temp-project.js';

/** Python with pytest: `RW_PYTHON`, else `python`, else `python3`. */
const PYTHON = [process.env.RW_PYTHON, 'python', 'python3'].find(
  (command) =>
    command !== undefined &&
    spawnSync(command, ['-m', 'pytest', '--version'], { encoding: 'utf8' }).status === 0,
);
const SCREENSHOT_DIR =
  process.env.RW_DOCS_SCREENSHOTS === '1' ? path.join(REPO_ROOT, 'docs', 'images') : undefined;

const FILES = {
  'pytest.ini': '[pytest]\ntestpaths = tests\n',
  'tests/conftest.py': `import pytest


@pytest.fixture
def broken_db():
    raise RuntimeError("database unavailable")


@pytest.fixture(params=["sqlite", "postgres"])
def engine(request):
    return request.param
`,
  'tests/api/test_users.py': `import pytest


def test_create_user(record_property):
    record_property("ticket", "QA-101")
    print("created user 42")
    assert True


def test_rename_user():
    expected = {"name": "Ada"}
    assert {"name": "Bob"} == expected, "user mismatch"


@pytest.mark.skip(reason="SSO is not ready")
def test_single_sign_on():
    pass


def test_profile(broken_db):
    pass


@pytest.mark.xfail(reason="known rounding bug")
def test_rounding():
    assert 0.1 + 0.2 == 0.3


@pytest.mark.smoke
@pytest.mark.parametrize("age", [18, 0, 65])
def test_valid_age(age):
    assert age > 0


def test_connects(engine):
    assert engine in ("sqlite", "postgres")


class TestPermissions:
    def test_admin(self):
        pass

    class TestGuest:
        def test_read_only(self):
            pass
`,
  'tests/api/test_orders.py': `def test_list_orders():\n    pass\n\n\ndef test_cancel_order():\n    pass\n`,
  'tests/unit/math_test.py': `import unittest


class MathCase(unittest.TestCase):
    def test_add(self):
        self.assertEqual(1 + 1, 2)
`,
  'tests/test_generated.py': `import pytest

for name in ["alpha", "beta"]:
    exec(f"def test_{name}(): pass")
`,
  'tests/test_syntax_error.py': 'def test_broken(:\n    pass\n',
  'tests/test_conditional.py': `import sys\n\nif sys.version_info >= (3, 8):\n    def test_modern_python():\n        pass\n`,
};

let root: string;
let report: ReportDataset;
let reportUrl: string;
let browser: Browser;
let api: typeof ReportWright;

function runPytest(junitXml: string, family: 'xunit1' | 'xunit2') {
  return spawnSync(
    PYTHON ?? 'python',
    [
      '-m',
      'pytest',
      '-k',
      'not orders',
      `--junitxml=${junitXml}`,
      '-o',
      `junit_family=${family}`,
      '-o',
      'junit_logging=system-out',
      '-p',
      'no:cacheprovider',
      '--continue-on-collection-errors',
    ],
    { cwd: root, encoding: 'utf8', timeout: 120_000 },
  );
}

function byTitle(title: string): TestCase {
  const found = report.testCases.find((testCase) => testCase.title === title);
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

describe.skipIf(PYTHON === undefined)('pytest JUnit XML import with a real pytest run', () => {
  beforeAll(async () => {
    root = createTempProject(FILES);
    const xunit2 = runPytest('reports/junit.xml', 'xunit2');
    // Failures and a collection error are intentional.
    expect(xunit2.status, `${xunit2.stdout}\n${xunit2.stderr}`).toBe(1);
    api = (await import(pathToFileURL(DIST_CJS_PATH).href)) as typeof ReportWright;
    const imported = await api.importPytestResults({
      junitXmlPath: 'reports/junit.xml',
      rootDir: root,
      title: 'Users API',
      projectName: 'users-api',
    });
    report = imported.dataset;
    const generated = await api.generateReport(report, {
      outputDir: 'reportwright-report',
      baseDir: root,
      attachmentBodies: imported.attachmentBodies,
      title: 'Users API',
    });
    expect(generated.warnings).toEqual([]);
    reportUrl = pathToFileURL(generated.indexHtmlPath).href;
    browser = await chromium.launch();
  }, 180_000);

  afterAll(async () => {
    await browser.close();
    removeTempProject(root);
  });

  it('maps every real pytest outcome', () => {
    const outcome = (title: string) => {
      const result = report.results.find((candidate) => candidate.testCaseId === byTitle(title).id);
      return result !== undefined ? `${result.status}/${result.rawStatus ?? ''}` : 'not executed';
    };
    expect(outcome('test_create_user')).toBe('passed/passed');
    expect(outcome('test_rename_user')).toBe('failed/failed');
    expect(outcome('test_single_sign_on')).toBe('skipped/skipped');
    expect(outcome('test_profile')).toBe('failed/error');
    expect(outcome('test_rounding')).toBe('expectedFailure/xfail');
    expect(outcome('test_valid_age[0]')).toBe('failed/failed');
    expect(outcome('test_connects[postgres]')).toBe('passed/passed');
    expect(outcome('test_read_only')).toBe('passed/passed');
    expect(outcome('test_add')).toBe('passed/passed');
    expect(outcome('test_list_orders')).toBe('not executed'); // deselected with -k

    const failure = report.results.find(
      (result) => result.testCaseId === byTitle('test_rename_user').id,
    )?.attempts[0]?.errors?.[0];
    expect(failure).toMatchObject({
      name: 'AssertionError',
      location: { filePath: 'tests/api/test_users.py', line: 12 },
    });
    expect(failure?.message).toContain('user mismatch');
    expect(failure?.stack).toContain('assert {"name": "Bob"} == expected');
    expect(failure?.message).not.toContain('#x1B');
    expect(report.globalErrors?.[0]?.error.message).toContain(
      'Collection error in tests.test_syntax_error',
    );
  });

  it('matches discovered and executed tests, including parametrized and nested ones', () => {
    const source = (title: string) => byTitle(title).discovery?.discoverySource;
    expect(source('test_create_user')).toBe('hybrid');
    expect(source('test_valid_age[18]')).toBe('hybrid');
    expect(source('test_connects[sqlite]')).toBe('hybrid'); // fixture params
    expect(source('test_read_only')).toBe('hybrid');
    expect(source('test_add')).toBe('hybrid'); // unittest.TestCase
    expect(source('test_list_orders')).toBe('static');
    expect(source('test_alpha')).toBe('execution'); // generated at import time
    expect(source('test_modern_python')).toBe('execution'); // defined under an if
    expect(byTitle('test_read_only').suiteHierarchy).toEqual(['TestPermissions', 'TestGuest']);
    expect(byTitle('test_valid_age[0]').tags).toEqual(['smoke']);
    expect(report.testCases.some((testCase) => testCase.title === 'test_valid_age')).toBe(false);
    expect(
      report.discovery?.diagnostics.map((item) => `${item.code} ${item.relativeFilePath ?? ''}`),
    ).toEqual(
      expect.arrayContaining([
        'PARSE_ERROR tests/test_syntax_error.py',
        'DYNAMIC_DECLARATION tests/test_conditional.py',
      ]),
    );
    expect(report.diagnostics?.map((item) => item.code)).toEqual(['PYTEST_COLLECTION_ERROR']);
  });

  it('gives the same identities for xunit1 and xunit2 reports', async () => {
    const xunit1 = runPytest('reports/junit-xunit1.xml', 'xunit1');
    expect(xunit1.status).toBe(1);
    const imported = await api.importPytestResults({
      junitXmlPath: 'reports/junit-xunit1.xml',
      rootDir: root,
    });
    const ids = (dataset: ReportDataset) =>
      dataset.testCases.map((testCase) => `${testCase.id} ${testCase.fullTitle}`).sort();
    expect(ids(imported.dataset)).toEqual(ids(report));
    // xunit1 carries pytest's own line numbers, which agree with static discovery.
    const executed = imported.dataset.testCases.find(
      (testCase) => testCase.title === 'test_single_sign_on',
    );
    expect(executed?.sourceLocation?.line).toBe(
      byTitle('test_single_sign_on').sourceLocation?.line,
    );
  });

  it('shows pytest tests, results, and coverage in the report', async () => {
    const page = await openPage('#/tests');
    const rows = page.locator('.rw-table-tests tbody tr');
    expect(await rows.count()).toBe(report.testCases.length);
    await page.getByLabel('Filter by discovery').selectOption('unexecuted');
    await expect.poll(() => rows.count()).toBe(2);
    expect((await rows.allTextContents()).join()).toContain('test_list_orders');
    await page.getByLabel('Filter by discovery').selectOption('');
    if (SCREENSHOT_DIR !== undefined) {
      await page.setViewportSize({ width: 1360, height: 1500 });
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'report-pytest.png') });
    }
    expect(page.problems).toEqual([]);
    await page.close();

    const overview = await openPage('');
    const coverage = report.testCases.filter(
      (testCase) => testCase.discovery?.discoverySource === 'hybrid',
    ).length;
    expect(await overview.locator('.rw-page').textContent()).toContain(
      `${String(coverage)} of ${String(coverage + 2)} discovered tests executed`,
    );
    expect(overview.problems).toEqual([]);
    await overview.close();
  });

  it('shows tracebacks, skip reasons, properties, and captured output on the test page', async () => {
    const failed = await openPage(`#/test/${byTitle('test_rename_user').id}`);
    await failed.getByText('Stack trace').first().click();
    const failedText = await failed.locator('.rw-page').textContent();
    expect(failedText).toContain('AssertionError');
    expect(failedText).toContain('tests/api/test_users.py:12');
    expect(failedText).toContain('Framework');
    if (SCREENSHOT_DIR !== undefined) {
      await failed.setViewportSize({ width: 1360, height: 1200 });
      await failed.screenshot({ path: path.join(SCREENSHOT_DIR, 'report-pytest-detail.png') });
    }
    expect(failed.problems).toEqual([]);
    await failed.close();

    const skipped = await openPage(`#/test/${byTitle('test_single_sign_on').id}`);
    expect(await skipped.locator('.rw-page').textContent()).toContain('SSO is not ready');
    await skipped.close();

    const created = await openPage(`#/test/${byTitle('test_create_user').id}`);
    const createdText = await created.locator('.rw-page').textContent();
    expect(createdText).toContain('QA-101');
    expect(createdText).toContain('stdout');
    expect(createdText).toContain('created user 42');
    // Only the test that printed has captured output; empty capture sections are dropped.
    const withOutput = report.results.filter((result) =>
      result.attempts.some((attempt) => (attempt.attachments ?? []).length > 0),
    );
    expect(withOutput.map((result) => result.testCaseId)).toEqual([byTitle('test_create_user').id]);
    expect(created.problems).toEqual([]);
    await created.close();
  });
});
