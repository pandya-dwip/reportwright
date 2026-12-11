import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
export const DIST_CJS_PATH = path.join(REPO_ROOT, 'dist', 'index.cjs');
/** The `reportwright/playwright` reporter entry (CommonJS build). */
export const DIST_PLAYWRIGHT_CJS_PATH = path.join(REPO_ROOT, 'dist', 'playwright.cjs');
const PLAYWRIGHT_CLI_PATH = require.resolve('@playwright/test/cli');
const PLAYWRIGHT_TEST_URL = pathToFileURL(require.resolve('@playwright/test')).href;

/** Title containing markup: must be displayed as text, never executed. */
export const MALICIOUS_TITLE = 'renders <img src=x onerror="window.__xss=1"> safely';
/** Error text trying to break out of the embedded data block. */
export const MALICIOUS_ERROR = '</script><script>window.__xss=2</script>';

const SPEC = (markerFile: string): string => `
import fs from 'node:fs';
import pw from ${JSON.stringify(PLAYWRIGHT_TEST_URL)};
const { expect, test } = pw;

test.describe('Checkout', () => {
  test.describe('Cart', () => {
    test('adds an item to the cart @smoke', async ({ page }, testInfo) => {
      await test.step('Open product page', async () => {
        await page.setContent('<main><h1>Trail Shoes</h1><p id="total">$100</p><button>Add to cart</button></main>');
      });
      await test.step('Add to cart', async () => {
        await page.getByRole('button', { name: 'Add to cart' }).click();
        await test.step('Verify product heading', async () => {
          await expect(page.getByRole('heading')).toHaveText('Trail Shoes');
        });
      });
      await testInfo.attach('product-page', { body: await page.screenshot(), contentType: 'image/png' });
      await testInfo.attach('cart.json', {
        body: Buffer.from(JSON.stringify({ items: [{ sku: 'TS-01', qty: 1 }] }, null, 2)),
        contentType: 'application/json',
      });
    });

    test('applies a discount code @regression', async ({ page }) => {
      await page.setContent('<p id="total">$100</p>');
      await test.step('Apply code SAVE10', async () => {
        await expect(page.locator('#total')).toHaveText('$90', { timeout: 500 });
      });
    });

    test('recovers on retry', async ({}, testInfo) => {
      const marker = ${JSON.stringify(markerFile)} + '.' + testInfo.project.name;
      if (!fs.existsSync(marker)) {
        fs.writeFileSync(marker, 'first attempt failed');
        expect(1, 'payment gateway warm-up').toBe(2);
      }
    });

    test.skip('uses the legacy checkout', async () => {});
  });

  test(${JSON.stringify(MALICIOUS_TITLE)}, async () => {
    throw new Error(${JSON.stringify(MALICIOUS_ERROR)});
  });
});
`;

const CONFIG = (reporterPath: string, options: Readonly<Record<string, unknown>>): string => `
export default {
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  retries: 1,
  workers: 2,
  use: { screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { browserName: 'chromium', headless: true } },
    { name: 'mobile', use: { browserName: 'chromium', headless: true, viewport: { width: 390, height: 844 } } },
  ],
  reporter: [[${JSON.stringify(reporterPath)}, ${JSON.stringify(options)}]],
};
`;

/**
 * Writes a small real Playwright project into `dir` and runs it with the built ReportWright reporter.
 * Two Chromium projects (desktop, mobile), retries, nested steps, screenshots, traces, and body attachments.
 */
export function runSampleProject(
  dir: string,
  reporterOptions: Readonly<Record<string, unknown>> = {},
): SpawnSyncReturns<string> {
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'tests', 'checkout.spec.mjs'),
    SPEC(path.join(dir, 'retry-marker')),
  );
  fs.writeFileSync(
    path.join(dir, 'playwright.config.mjs'),
    CONFIG(DIST_PLAYWRIGHT_CJS_PATH, {
      title: 'Storefront E2E',
      projectName: 'storefront',
      ...reporterOptions,
    }),
  );
  return spawnSync(process.execPath, [PLAYWRIGHT_CLI_PATH, 'test'], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 120_000,
  });
}
