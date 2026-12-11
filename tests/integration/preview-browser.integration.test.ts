import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { REPO_ROOT, runSampleProject } from '../helpers/sample-playwright-project.js';

const CLI_PATH = path.join(REPO_ROOT, 'dist', 'cli.js');

let workDir: string;
let reportDir: string;
let origin: string;
let cli: ChildProcessWithoutNullStreams;
let cliOutput = '';
let browser: Browser;

async function freePort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as net.AddressInfo;
  await new Promise<void>((resolve) =>
    probe.close(() => {
      resolve();
    }),
  );
  return port;
}

/** A page that records console problems, page errors, failed and non-local requests. */
async function openPage(url: string): Promise<{ page: Page; problems: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      problems.push(`console ${message.type()}: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`request failed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400) {
      problems.push(`HTTP ${String(response.status())}: ${response.url()}`);
    }
  });
  page.on('request', (request) => {
    if (!request.url().startsWith(origin) && !request.url().startsWith('data:')) {
      problems.push(`non-local request: ${request.url()}`);
    }
  });
  await page.goto(url);
  await page.locator('.rw-page').first().waitFor();
  return { page, problems };
}

describe('reportwright preview in a real browser (built CLI, http://)', () => {
  beforeAll(async () => {
    expect(fs.existsSync(CLI_PATH), 'run `npm run build` first').toBe(true);
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-preview-ui-'));
    const project = path.join(workDir, 'project');
    const run = runSampleProject(project);
    expect(run.status, `stdout:\n${run.stdout}\nstderr:\n${run.stderr}`).toBe(1);
    // The preview must not need the test project: move the report out and delete the project.
    reportDir = path.join(workDir, 'moved-report');
    fs.cpSync(path.join(project, 'reportwright-report'), reportDir, { recursive: true });
    fs.rmSync(project, { recursive: true, force: true });

    const port = await freePort();
    origin = `http://127.0.0.1:${String(port)}`;
    cli = spawn(process.execPath, [CLI_PATH, 'preview', reportDir, '--port', String(port)]);
    cli.stdout.setEncoding('utf8');
    cli.stderr.setEncoding('utf8');
    await new Promise<void>((resolve, reject) => {
      cli.stdout.on('data', (chunk: string) => {
        cliOutput += chunk;
        if (cliOutput.includes('Press Ctrl+C to stop.')) {
          resolve();
        }
      });
      cli.stderr.on('data', (chunk: string) => {
        cliOutput += chunk;
      });
      cli.once('exit', (code) => {
        reject(new Error(`preview exited early (${String(code)}):\n${cliOutput}`));
      });
    });
    browser = await chromium.launch();
  }, 180_000);

  afterAll(async () => {
    await browser.close();
    if (cli.exitCode === null) {
      cli.kill('SIGTERM');
    }
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it('prints the report folder and the local URL', () => {
    expect(cliOutput).toContain('ReportWright Preview');
    expect(cliOutput).toContain(`  Report: ${reportDir}\n`);
    expect(cliOutput).toContain(`  Local:  ${origin}/\n`);
  });

  it('renders the dashboard and navigates every section without errors', async () => {
    const { page, problems } = await openPage(`${origin}/`);
    expect(await page.locator('.rw-header-report').textContent()).toBe('Storefront E2E');
    for (const section of [
      'Test Cases',
      'Test Executions',
      'Failures & Analysis',
      'Attachments',
      'Report Settings',
      'Overview',
    ]) {
      await page.locator('.rw-nav-item', { hasText: section }).click();
      await expect.poll(() => page.locator('.rw-page-title').textContent()).toBe(section);
    }
    expect(problems).toEqual([]);
    await page.close();
  });

  it('keeps search and filter state across direct navigation and refresh', async () => {
    const { page, problems } = await openPage(`${origin}/#/tests`);
    const rows = page.locator('.rw-table-tests tbody tr');
    expect(await rows.count()).toBe(5);
    await page.getByLabel('Search test cases').fill('discount');
    await expect.poll(() => rows.count()).toBe(1);
    await page.getByLabel('Search test cases').fill('');
    await page.getByLabel('Filter by status').selectOption('flaky');
    await expect.poll(() => rows.count()).toBe(1);
    expect(await rows.first().textContent()).toContain('recovers on retry');
    await page.close();

    const direct = await openPage(`${origin}/#/tests?q=discount`);
    const directRows = direct.page.locator('.rw-table-tests tbody tr');
    await expect.poll(() => directRows.count()).toBe(1);
    await direct.page.reload();
    await direct.page.locator('.rw-page').first().waitFor();
    await expect.poll(() => directRows.count()).toBe(1);
    expect(await directRows.first().textContent()).toContain('applies a discount code');
    expect([...problems, ...direct.problems]).toEqual([]);
    await direct.page.close();
  });

  it('loads screenshot and JSON attachments over HTTP', async () => {
    const { page, problems } = await openPage(`${origin}/#/attachments?q=product-page`);
    const rows = page.locator('.rw-table tbody tr:not(.rw-preview-row)');
    await rows.first().getByRole('button', { name: 'Preview' }).click();
    await expect
      .poll(() =>
        page.evaluate("document.querySelector('.rw-preview-row img.rw-image')?.naturalWidth > 0"),
      )
      .toBe(true);
    const src = await page.locator('.rw-preview-row img.rw-image').first().getAttribute('src');
    const direct = await page.request.get(new URL(src ?? '', `${origin}/`).href);
    expect(direct.status()).toBe(200);
    expect(direct.headers()['content-type']).toBe('image/png');

    await page.getByLabel('Search attachments').fill('cart.json');
    await page
      .locator('.rw-table tbody tr:not(.rw-preview-row)')
      .first()
      .getByRole('button', { name: 'Preview' })
      .click();
    expect(await page.locator('.rw-attachment-text').first().textContent()).toContain('TS-01');
    expect(problems).toEqual([]);
    await page.close();
  });

  it.runIf(process.platform !== 'win32')(
    'stops on SIGTERM with exit code 0 and frees the port',
    async () => {
      const exited = new Promise<number | null>((resolve) => cli.once('exit', resolve));
      cli.kill('SIGTERM');
      expect(await exited).toBe(0);
      expect(cliOutput).toContain('Stopping ReportWright Preview');
      const probe = net.createServer();
      await new Promise<void>((resolve, reject) => {
        probe.once('error', reject);
        probe.listen(Number(new URL(origin).port), '127.0.0.1', resolve);
      });
      await new Promise<void>((resolve) =>
        probe.close(() => {
          resolve();
        }),
      );
    },
  );
});
