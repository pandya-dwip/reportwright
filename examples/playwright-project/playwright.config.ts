import { defineConfig, devices } from '@playwright/test';
import type { PlaywrightReporterOptions } from 'reportwright/playwright';

const reportWrightOptions: PlaywrightReporterOptions = {
  title: 'Example Storefront E2E Report',
  projectName: 'example-storefront',
  attachments: {
    enabled: true,
    includeScreenshots: true,
    includeVideos: true,
    includeTraces: true,
  },
  onComplete: (dataset) => {
    console.log(
      `[ReportWright] Collected ${String(dataset.testCases.length)} test cases, ` +
        `${String(dataset.results.length)} results (status: ${dataset.executionStatus}).`,
    );
  },
};

export default defineConfig({
  testDir: './tests',
  retries: 1,
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },
  ],
  reporter: [['list'], ['reportwright/playwright', reportWrightOptions]],
});
