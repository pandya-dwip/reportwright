import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { generateReport, parseReportDocument, type ReportDocument } from '../../src/index.js';
import { buildDataset } from '../fixtures/report-dataset.js';
import {
  MALICIOUS_TITLE,
  REPO_ROOT,
  runSampleProject,
} from '../helpers/sample-playwright-project.js';

/** Set RW_DOCS_SCREENSHOTS=1 to refresh the README/docs screenshots from this run. */
const SCREENSHOT_DIR =
  process.env.RW_DOCS_SCREENSHOTS === '1' ? path.join(REPO_ROOT, 'docs', 'images') : undefined;

let workDir: string;
let reportUrl: string;
let report: ReportDocument;
let browser: Browser;

interface PageProblems {
  readonly problems: string[];
}

async function openPage(hash = ''): Promise<Page & PageProblems> {
  const page = (await browser.newPage({ viewport: { width: 1360, height: 900 } })) as Page &
    PageProblems;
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
  Object.assign(page, { problems });
  await page.goto(`${reportUrl}${hash}`);
  await page.locator('.rw-page').first().waitFor();
  return page;
}

describe('generated HTML report in a real browser (file://)', () => {
  beforeAll(async () => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-ui-'));
    const run = runSampleProject(workDir);
    // The sample project contains intentionally failing tests.
    expect(run.status, `stdout:\n${run.stdout}\nstderr:\n${run.stderr}`).toBe(1);
    const outputDir = path.join(workDir, 'reportwright-report');
    expect(run.stdout).toContain(`ReportWright report: ${path.join(outputDir, 'index.html')}`);
    reportUrl = pathToFileURL(path.join(outputDir, 'index.html')).href;
    report = parseReportDocument(
      fs.readFileSync(path.join(outputDir, 'data', 'report.json'), 'utf8'),
    );
    browser = await chromium.launch();
  }, 180_000);

  afterAll(async () => {
    await browser.close();
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it('collects the real run into the report data', () => {
    const { summary, dataset } = report;
    expect(dataset.testCases).toHaveLength(5);
    expect(dataset.results).toHaveLength(10);
    expect(summary.results.counts).toMatchObject({ passed: 4, failed: 4, skipped: 2 });
    expect(summary.results.flaky).toBe(2);
    expect(summary.byProject.map((group) => group.name)).toEqual(['desktop', 'mobile']);
    // Body-only attachments (screenshot buffer, JSON) were written into the report.
    const bodyShot = Object.entries(report.assets).find(([id]) =>
      dataset.results.some((result) =>
        result.attempts.some((attempt) =>
          attempt.attachments?.some((item) => item.id === id && item.name === 'product-page'),
        ),
      ),
    );
    expect(bodyShot?.[1].status).toBe('available');
    expect(Object.values(report.assets).every((asset) => asset.status === 'available')).toBe(true);
  });

  it('renders the overview with real metrics, no network access, and no errors', async () => {
    const page = await openPage();
    await expect.poll(() => page.locator('.rw-page-title').textContent()).toBe('Overview');
    expect(await page.locator('.rw-header-report').textContent()).toBe('Storefront E2E');
    expect(await page.locator('.rw-run-status').textContent()).toBe('Failed');
    expect(await page.locator('.rw-stat-value').first().textContent()).toBe('50.0%');
    expect(await page.locator('.rw-tile-failed .rw-status-tile-value').textContent()).toBe('4');
    expect(await page.locator('.rw-tile-flaky .rw-status-tile-value').textContent()).toBe('2');
    if (SCREENSHOT_DIR !== undefined) {
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'report-overview.png') });
    }
    expect(page.problems).toEqual([]);
    await page.close();
  });

  it('navigates every section from the sidebar', async () => {
    const page = await openPage();
    const sections: [string, string][] = [
      ['Test Cases', 'Test Cases'],
      ['Test Executions', 'Test Executions'],
      ['Failures & Analysis', 'Failures & Analysis'],
      ['Attachments', 'Attachments'],
      ['Report Settings', 'Report Settings'],
      ['Overview', 'Overview'],
    ];
    for (const [link, title] of sections) {
      await page.locator('.rw-nav-item', { hasText: link }).click();
      await expect.poll(() => page.locator('.rw-page-title').textContent()).toBe(title);
      expect(await page.locator('.rw-nav-item[aria-current="page"]').textContent()).toContain(link);
    }
    expect(page.problems).toEqual([]);
    await page.close();
  });

  it('searches and filters test cases', async () => {
    const page = await openPage('#/tests');
    const rows = page.locator('.rw-table-tests tbody tr');
    expect(await rows.count()).toBe(5);

    await page.getByLabel('Search test cases').fill('discount');
    await expect.poll(() => rows.count()).toBe(1);
    expect(await rows.first().textContent()).toContain('applies a discount code');
    expect(page.url()).toContain('q=discount');

    await page.getByLabel('Search test cases').fill('');
    await page.getByLabel('Filter by status').selectOption('flaky');
    await expect.poll(() => rows.count()).toBe(1);
    expect(await rows.first().textContent()).toContain('recovers on retry');

    await page.getByLabel('Filter by status').selectOption('skipped');
    await expect.poll(() => rows.count()).toBe(1);
    await page.getByLabel('Filter by status').selectOption('all');
    await page.getByLabel('Filter by tag').selectOption('@smoke');
    await expect.poll(() => rows.count()).toBe(1);

    await page.getByLabel('Filter by tag').selectOption('');
    await page.getByLabel('Search test cases').fill('no such test');
    await expect
      .poll(() => page.locator('.rw-empty-title').textContent())
      .toBe('No matching test cases');
    expect(page.problems).toEqual([]);
    await page.close();
  });

  it('shows separate project results and the full attempt history for a retried test', async () => {
    const page = await openPage('#/tests?q=recovers');
    await page.locator('.rw-table-tests a.rw-link', { hasText: 'recovers on retry' }).click();
    await expect.poll(() => page.locator('.rw-page-title').textContent()).toBe('recovers on retry');

    const tabs = page.getByRole('tab');
    expect(await tabs.allTextContents()).toEqual(['desktopPassed', 'mobilePassed']);
    const attempts = page.locator('.rw-attempt');
    expect(await attempts.count()).toBe(2);
    expect(await attempts.nth(0).textContent()).toContain('Failed');
    expect(await attempts.nth(1).textContent()).toContain('Passed');
    expect(await page.locator('.rw-badge-flaky').count()).toBe(1);

    await attempts.nth(0).click();
    expect(await page.locator('.rw-error-message').first().textContent()).toContain(
      'payment gateway warm-up',
    );
    expect(await page.locator('.rw-attachment').count()).toBeGreaterThan(0);

    await tabs.nth(1).click();
    expect(await page.locator('.rw-result-summary').textContent()).toContain('mobile');
    if (SCREENSHOT_DIR !== undefined) {
      await attempts.nth(0).click();
      await page.setViewportSize({ width: 1360, height: 1700 });
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'report-test-detail.png'),
      });
    }
    expect(page.problems).toEqual([]);
    await page.close();
  });

  it('renders nested steps, failed steps, and expected/actual values', async () => {
    const page = await openPage('#/tests?q=discount');
    await page.locator('.rw-table-tests a.rw-link').first().click();
    await page
      .locator('.rw-step-failed .rw-step-title', { hasText: 'Apply code SAVE10' })
      .first()
      .waitFor();
    expect(await page.locator('.rw-expect-expected pre').first().textContent()).toContain('$90');
    expect(await page.locator('.rw-expect-actual pre').first().textContent()).toContain('$100');

    await page.goto(`${reportUrl}#/tests?q=adds`);
    await page.locator('.rw-table-tests a.rw-link').first().click();
    const parent = page.locator('.rw-step-details', { hasText: 'Add to cart' }).first();
    await parent.locator('summary').first().click();
    await parent.locator('.rw-step-title', { hasText: 'Verify product heading' }).waitFor();
    expect(page.problems).toEqual([]);
    await page.close();
  });

  it('previews screenshots and JSON attachments from the copied files', async () => {
    const page = await openPage('#/attachments?q=product-page');
    const rows = page.locator('.rw-table tbody tr:not(.rw-preview-row)');
    expect(await rows.count()).toBe(2);
    await rows.first().getByRole('button', { name: 'Preview' }).click();
    const image = page.locator('.rw-preview-row img.rw-image').first();
    await image.waitFor();
    await expect
      .poll(() =>
        page.evaluate("document.querySelector('.rw-preview-row img.rw-image').naturalWidth > 0"),
      )
      .toBe(true);

    await page.getByLabel('Search attachments').fill('cart.json');
    await page
      .locator('.rw-table tbody tr:not(.rw-preview-row)')
      .first()
      .getByRole('button', { name: 'Preview' })
      .click();
    expect(await page.locator('.rw-attachment-text').first().textContent()).toContain('TS-01');

    await page.getByLabel('Search attachments').fill('');
    await page.getByLabel('Filter by category').selectOption('trace');
    expect(await page.locator('.rw-table tbody tr:not(.rw-preview-row)').count()).toBeGreaterThan(
      0,
    );
    expect(page.problems).toEqual([]);
    await page.close();
  });

  it('groups failures with an honest heuristic note and lists flaky results', async () => {
    const page = await openPage('#/failures');
    expect(await page.locator('.rw-note').first().textContent()).toContain(
      'do not prove a shared root cause',
    );
    const signatures = await page.locator('.rw-signature').allTextContents();
    expect(signatures.some((text) => text.includes('toHaveText'))).toBe(true);
    expect(signatures.every((text) => !text.startsWith('Error: Error:'))).toBe(true);
    expect(await page.locator('.rw-card', { hasText: 'Flaky results (2)' }).count()).toBe(1);
    if (SCREENSHOT_DIR !== undefined) {
      await page.setViewportSize({ width: 1360, height: 1180 });
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'report-failures.png') });
    }
    expect(page.problems).toEqual([]);
    await page.close();
  });

  it('shows malicious test titles and error messages as inert text', async () => {
    const page = await openPage('#/tests');
    expect(await page.getByText(MALICIOUS_TITLE).count()).toBeGreaterThan(0);
    await page.goto(`${reportUrl}#/failures`);
    await page.locator('.rw-page-title').waitFor();
    expect(await page.locator('img[src="x"]').count()).toBe(0);
    expect(await page.evaluate('typeof window.__xss')).toBe('undefined');
    expect(page.problems).toEqual([]);
    await page.close();
  });

  it('switches themes and shows report metadata', async () => {
    const page = await openPage('#/settings');
    expect(await page.locator('.rw-kv').first().textContent()).toContain(report.generator.version);
    expect(await page.locator('.rw-kv').first().textContent()).toContain(report.schemaVersion);
    await page.getByRole('button', { name: 'Dark', exact: true }).click();
    expect(await page.locator('html').getAttribute('data-theme')).toBe('dark');
    await page.getByRole('button', { name: 'Toggle dark theme' }).click();
    expect(await page.locator('html').getAttribute('data-theme')).toBe('light');
    expect(page.problems).toEqual([]);
    await page.close();
  });

  it('collapses the sidebar into an overlay on small screens', async () => {
    const page = await openPage();
    await page.setViewportSize({ width: 600, height: 900 });
    const sidebar = page.locator('#rw-sidebar');
    await expect
      .poll(async () => {
        const box = await sidebar.boundingBox();
        return (box?.x ?? 0) + (box?.width ?? 0);
      })
      .toBeLessThanOrEqual(0);
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
    await expect.poll(async () => (await sidebar.boundingBox())?.x).toBe(0);
    await page.locator('.rw-nav-item', { hasText: 'Test Cases' }).click();
    await expect.poll(() => page.locator('.rw-page-title').textContent()).toBe('Test Cases');
    await page.close();
  });

  it('stays responsive with a large report', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-ui-large-'));
    try {
      const result = await generateReport(
        buildDataset({ tests: 3000, projects: ['chromium', 'firefox'] }),
        { baseDir: dir },
      );
      const page = await browser.newPage();
      const started = Date.now();
      await page.goto(`${pathToFileURL(result.indexHtmlPath).href}#/tests`);
      await page.locator('.rw-table-tests tbody tr').first().waitFor();
      const loadMs = Date.now() - started;
      expect(await page.locator('.rw-table-tests tbody tr').count()).toBe(50);
      const filterStarted = Date.now();
      await page.getByLabel('Search test cases').fill('total 2999');
      await expect.poll(() => page.locator('.rw-table-tests tbody tr').count()).toBe(1);
      const filterMs = Date.now() - filterStarted;
      console.log(`large report UI: load ${String(loadMs)} ms, search ${String(filterMs)} ms`);
      expect(loadMs).toBeLessThan(5000);

      // 2,000 failing and 2,000 flaky results: lists render in pages of 100, not all at once.
      await page.goto(`${pathToFileURL(result.indexHtmlPath).href}#/failures`);
      const firstGroup = page.locator('.rw-failure-list').first();
      await firstGroup.locator('.rw-failure').first().waitFor();
      expect(await firstGroup.locator('.rw-failure').count()).toBe(100);
      const more = page.locator('.rw-show-more').first();
      await expect.poll(() => more.textContent()).toBe('Show 100 more (1900 remaining)');
      await more.click();
      expect(await firstGroup.locator('.rw-failure').count()).toBe(200);
      await page.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
