/**
 * `reportwright/playwright`: the Playwright Test reporter and adapter.
 *
 * Kept out of the package root so that the root's declarations never reference
 * `@playwright/test`; pytest-only and API-only users need no Playwright install.
 * Playwright loads the default export: `reporter: [['reportwright/playwright', options]]`.
 */
export {
  createPlaywrightReporter,
  playwrightAdapter,
  registerPlaywrightAdapter,
  ReportWrightPlaywrightReporter,
  ReportWrightPlaywrightReporter as default,
  type PlaywrightExecutionSnapshot,
} from './adapters/playwright/index.js';
export type {
  PlaywrightCollectionDiagnostic,
  PlaywrightExecutionDataset,
  PlaywrightGlobalError,
  PlaywrightReporterOptions,
} from './adapters/playwright/index.js';
