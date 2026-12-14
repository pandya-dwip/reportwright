# ReportWright Playwright Integration

ReportWright provides an official Playwright Test reporter (`ReportWrightPlaywrightReporter`) and adapter (`playwrightAdapter`) that collect Playwright execution lifecycle events and normalize them into ReportWright's framework-independent core domain models in memory.

When the run ends, the reporter also writes a standalone offline HTML report (see [§12 Automatic Report Generation](#12-automatic-report-generation) and [Report Generation](../report-generation.md)).

## 1. Installation Requirements

- **Node.js:** `>= 22`
- **Playwright Test:** `@playwright/test >=1.40.0` (declared as an optional peer dependency; ReportWright never bundles Playwright or installs a duplicate copy)
- **Package:** `reportwright`; the reporter is imported from `reportwright/playwright` (ESM and CommonJS supported)

## 2. Playwright Version Compatibility

Supported: `@playwright/test >=1.40.0`. CI runs the reporter tests against `1.40.0`, the minimum, and against the version in the repository's lockfile (currently `1.65.x`), and type-checks the reporter against the `1.40.0` typings. Only documented Playwright reporter types and lifecycle hooks are used.

Some reporter API members appeared after 1.40. Where one is missing, the reporter derives the same information or leaves the field out; it never fails the run:

| Member                        | Since | On older versions                                                                                    |
| :---------------------------- | :---- | :--------------------------------------------------------------------------------------------------- |
| `TestCase.tags`               | 1.42  | Tags are taken from the `@tokens` in describe and test titles, as Playwright itself does.            |
| `Suite.type`                  | 1.44  | Derived from the suite's depth (root, project, file, describe); test IDs are unchanged.              |
| `TestError.cause`             | 1.49  | No `cause` is recorded.                                                                              |
| `TestResult.annotations`      | 1.52  | Attempt annotations come from `TestCase.annotations` at the end of the attempt.                      |
| `FullConfig.tags`             | 1.57  | No config-level tags are recorded.                                                                   |
| `TestStep.subtitle`           | 1.63  | No step subtitle is recorded.                                                                        |
| `FullConfig.filteredProjects` | 1.64  | The execution's project list contains every configured project, including ones `--project` excluded. |

## 3. Reporter Configuration

`ReportWrightPlaywrightReporter` accepts `PlaywrightReporterOptions`, which extends `ReportWrightUserConfig` (validated via `resolveConfig` / `ConfigValidationError`) with reporter-specific options:

| Option        | Type                                                             | Default                      | Description                                                                                                                                     |
| :------------ | :--------------------------------------------------------------- | :--------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`     | `boolean`                                                        | `true`                       | Enables or disables event collection for the run.                                                                                               |
| `outputDir`   | `string`                                                         | `'reportwright-report'`      | Report directory; relative paths resolve against the directory containing `playwright.config`.                                                  |
| `theme`       | `'light' \| 'dark' \| 'system'`                                  | `'light'`                    | Initial report theme; readers can switch it in the report.                                                                                      |
| `report`      | `Partial<ReportGenerationConfig>`                                | See `DEFAULT_CONFIG`         | `enabled` (write the HTML report, default `true`), `cleanOutputDir`, `includePassedTests`.                                                      |
| `title`       | `string`                                                         | `'ReportWright Test Report'` | Display report title.                                                                                                                           |
| `projectName` | `string`                                                         | `'Default Project'`          | Project name associated with the execution.                                                                                                     |
| `attachments` | `Partial<AttachmentConfig>`                                      | See `DEFAULT_CONFIG`         | Attachment collection and copying (`enabled`, `mode`, `outputDir`, `includeScreenshots`, `includeVideos`, `includeTraces`, `maxFileSizeBytes`). |
| `onComplete`  | `(dataset: PlaywrightExecutionDataset) => void \| Promise<void>` | `undefined`                  | Callback invoked once when the run finalizes.                                                                                                   |
| `registry`    | `AdapterRegistry`                                                | `undefined`                  | Optional registry onto which `playwrightAdapter` is explicitly registered.                                                                      |
| `executionId` | `string`                                                         | Auto-generated UUID          | Optional explicit execution ID override.                                                                                                        |
| `reportId`    | `string`                                                         | Auto-generated UUID          | Optional explicit report ID override.                                                                                                           |

Invalid configuration values throw `ConfigValidationError` immediately when the reporter is constructed.

**Relative paths.** `relativeFilePath`, source locations, and attachment `relativePath` are resolved against `discovery.rootDir` when set, otherwise against Playwright's reporter `config.rootDir` (which Playwright sets to the configured `testDir`). A test at `<testDir>/auth.spec.ts` therefore gets `relativeFilePath: 'auth.spec.ts'`. A relative `discovery.rootDir` is resolved against the directory containing `playwright.config`, like `outputDir`. Set `discovery: { rootDir: '.' }` for paths relative to the config directory. Static discovery uses the same root, so discovered and executed tests get the same IDs.

## 4. Registering ReportWright in `playwright.config.ts`

Configure ReportWright by its Playwright entry point, `reportwright/playwright` (Playwright loads its default export), or construct a reporter instance explicitly with `createPlaywrightReporter`. Everything Playwright-specific is imported from `reportwright/playwright`; the package root (`reportwright`) holds only framework-independent APIs and never needs Playwright installed.

```ts
import { defineConfig, devices } from '@playwright/test';
import type { PlaywrightReporterOptions } from 'reportwright/playwright';

const reportWrightOptions: PlaywrightReporterOptions = {
  title: 'Storefront E2E Suite',
  projectName: 'storefront-web',
  attachments: {
    enabled: true,
    includeScreenshots: true,
    includeVideos: true,
    includeTraces: true,
  },
  onComplete: (dataset) => {
    console.log(
      `Collected ${dataset.testCases.length} test cases and ${dataset.results.length} results.`,
    );
  },
};

export default defineConfig({
  testDir: './tests',
  retries: 1,
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
  reporter: [['list'], ['reportwright/playwright', reportWrightOptions]],
});
```

See [examples/playwright-project/playwright.config.ts](../../examples/playwright-project/playwright.config.ts) for a complete runnable configuration example.

## 5. Accessing Collected Execution Data

There are two supported ways to access the collected `PlaywrightExecutionDataset`:

1. **Via the `onComplete` callback** (recommended for `playwright.config.ts`):

   ```ts
   onComplete: (dataset) => {
     // dataset.metadata, dataset.execution, dataset.testCases,
     // dataset.suites, dataset.results, dataset.globalErrors, dataset.diagnostics
   };
   ```

2. **Programmatically via `createPlaywrightReporter()`** (for custom test runners or programmatic usage):

   ```ts
   import { createPlaywrightReporter } from 'reportwright/playwright';

   const reporter = createPlaywrightReporter({ title: 'API Checks' });
   // After Playwright finishes onEnd / onExit:
   const dataset = reporter.getDataset();
   ```

The returned `PlaywrightExecutionDataset` is shallow-frozen and immutable so internal collector maps are never exposed.

## 6. Supported Lifecycle Events

`ReportWrightPlaywrightReporter` implements the following official `Reporter` methods:

- `onBegin(config, suite)` — Captures run start timestamp, `FullConfig` metadata, projects/browsers, and registers the suite and test-case hierarchy.
- `onTestBegin(test, result)` — Lazily ensures test/suite registration and tracks in-flight attempts.
- `onStepBegin(test, result, step)` / `onStepEnd(test, result, step)` — Tracks active top-level steps as fallback diagnostics for interrupted attempts.
- `onTestEnd(test, result)` — Maps attempt status, duration, worker index, nested steps, errors, and file/body attachments into a `TestAttempt` and updates the logical `TestResult`.
- `onError(error, workerInfo)` — Captures global worker/runner errors into `dataset.globalErrors` without attaching them to unrelated test cases.
- `onEnd(result)` / `onExit()` — Performs idempotent finalization, resolves any incomplete in-flight attempts as `'interrupted'`, builds `TestExecution` and `ReportMetadata`, and delivers `onComplete` at most once.
- `printsToStdio()` — Returns `false` so Playwright keeps standard terminal output active.

## 7. Status, Retry, and Attempt Behavior

- **1-based attempt numbers:** Playwright's 0-based `result.retry` maps to `attemptNumber = result.retry + 1`.
- **Canonical attempt ownership:** Each attempt owns its `errors`, `steps`, `attachments`, `durationMs`, timestamps, and `status`. Previous failed attempts are always preserved when a later retry passes.
- **Logical `TestResult` status:** Taken from the final attempt; `retryCount` equals `attempts.length - 1`. A test that fails and then passes on retry is `'passed'`, with every earlier failed attempt retained and Playwright's own verdict kept in `result.metadata.outcome` (`'flaky'`). The generated report marks such results as **flaky** (passed after an earlier failed, timed-out, or interrupted attempt).
- **Exact status mapping** (per attempt, via `normalizeStatus()`; `rawStatus` always holds Playwright's `result.status`):

  | Playwright `result.status` | `test.expectedStatus`  | ReportWright `status` | Notes                                                                   |
  | :------------------------- | :--------------------- | :-------------------- | :---------------------------------------------------------------------- |
  | `passed`                   | `passed`               | `passed`              |                                                                         |
  | `failed`                   | `passed`               | `failed`              |                                                                         |
  | `failed`                   | `failed` (`test.fail`) | `expectedFailure`     | Expected failure.                                                       |
  | `passed`                   | `failed` (`test.fail`) | `failed`              | Unexpected pass; `metadata.unexpectedPass: true`.                       |
  | `timedOut`                 | any                    | `timedOut`            | `attempt.metadata.timeoutMs` holds the limit.                           |
  | `skipped`                  | any                    | `skipped`             |                                                                         |
  | `interrupted`              | any                    | `interrupted`         |                                                                         |
  | _no `onTestEnd` received_  | any                    | `interrupted`         | Synthesized at finalization; `INCOMPLETE_ATTEMPT_FINALIZED` diagnostic. |

- **Step status:** a step with an error is `failed` (or `timedOut` when the error message mentions a timeout); a step Playwright never finished (`duration: -1`) is `interrupted`; otherwise `passed`. All step categories (`test.step`, `pw:api`, `expect`, `hook`, `fixture`, ...) are preserved in `step.category` so presentation can filter later.
- **Cross-project deduplication:** Running one test across multiple Playwright projects (e.g., `chromium` and `firefox`) produces **one** logical `TestCase` (via `createStableTestCaseId`) and **separate** `TestResult` records per project.

## 8. Attachment Handling

- Respects `attachments.enabled`, `includeScreenshots`, `includeVideos`, `includeTraces`, and `maxFileSizeBytes`.
- **File-backed attachments (`path`):** Preserves `filePath` and normalized `relativePath` and inspects file size safely. Missing files on disk never crash the reporter—metadata is kept with `metadata.missingFile: true` and an `ATTACHMENT_FILE_MISSING` diagnostic.
- **Type inference:** `image/*` → `screenshot`, `video/*` → `video`, names containing `trace` with a zip content type → `trace`, JSON content types → `json`, `text/*` → `log` (when the name mentions log/stdout/stderr) or `text`, anything else → `custom`.
- **Size limit:** attachments larger than `maxFileSizeBytes` are kept with `metadata.exceedsMaxFileSize: true` and an `ATTACHMENT_EXCEEDS_MAX_SIZE` diagnostic, never silently dropped.
- **Disabled collection:** with `attachments.enabled: false`, `attempt.attachments` is omitted entirely.
- **Buffer-backed attachments (`body`):** binary payloads are **not** stored in the domain model. The dataset records the byte length in `sizeBytes` with `metadata: { source: 'buffer', materialized: false }`. The reporter keeps the bytes separately and hands them to the report generator, which writes them into the report's `attachments/` folder.

## 9. Collection Diagnostics

Non-fatal problems are recorded in `dataset.diagnostics` instead of crashing the run:

| Code                           | Meaning                                                                       |
| :----------------------------- | :---------------------------------------------------------------------------- |
| `ATTACHMENT_FILE_MISSING`      | Attachment `path` does not exist on disk; metadata kept, `missingFile: true`. |
| `ATTACHMENT_NO_SOURCE`         | Attachment had neither `path` nor `body`.                                     |
| `ATTACHMENT_INVALID_ENTRY`     | Attachment entry was not an object; skipped.                                  |
| `ATTACHMENT_INVALID_METADATA`  | Missing name/content type; fallback values used.                              |
| `ATTACHMENT_EXCEEDS_MAX_SIZE`  | Attachment exceeds `maxFileSizeBytes`; kept and flagged.                      |
| `TEST_OUTSIDE_ROOT_DIR`        | Test file is outside the root directory; a fallback ID was used.              |
| `DUPLICATE_TEST_END_EVENT`     | A second `onTestEnd` for the same attempt was ignored.                        |
| `INCOMPLETE_ATTEMPT_FINALIZED` | An attempt started but never ended; finalized as `interrupted`.               |

Global runner/worker errors (`onError`) go to `dataset.globalErrors`, never to a test case.

## 10. Known Limitations

- **Discovery does not follow Playwright's filters:** static discovery lists every test declared in source; tests removed by `grep`, `testIgnore`, `testMatch` or `.only` are shown as **not executed**. Tests declared in loops or with computed titles are not discovered statically (they still appear when executed). See [Test Discovery](../test-discovery.md#16-known-limitations).
- **Browser metadata depends on project configuration:** Browser info is extracted strictly from `project.use` (`browserName`, `defaultBrowserType`, `channel`, `headless`) and is omitted for non-browser projects rather than guessed from project names.
- **Browser version is not collected:** Playwright's reporter API does not expose the launched browser version, so `BrowserInfo.version` is omitted.
- **No structured diff:** `ErrorInfo.expected` / `actual` are extracted from Playwright's `Expected:` / `Received:` message lines when present; the full diff remains in `message`, with no separate diff field.
- **Step timeout detection is heuristic:** Playwright reports no per-step status, so `timedOut` steps are recognised by their error message.
- **Tests that never start** (e.g., after `maxFailures` or Ctrl+C) appear in `dataset.testCases` and the suite tree but have no `TestResult`; no outcome is invented for them.

## 11. Running the Tests

`npm test` runs the unit tests and the real Playwright integration tests in `tests/integration/`. The integration tests launch the Playwright CLI against the **built** reporter in `dist/` (CommonJS and ESM), so run `npm run build` first. The report UI test (`report-ui.integration.test.ts`) and the discovery test (`discovery.integration.test.ts`) run sample projects with Chromium and drive the generated report over `file://`, so they need the Chromium browser installed (`npx playwright install chromium`).

To check the minimum supported Playwright locally, as CI's `playwright-minimum` job does (no browsers needed):

```bash
npm run build
npm install --no-save @playwright/test@1.40.0
npx tsc -p tsconfig.playwright-compat.json
npx vitest run tests/integration/playwright-compat.integration.test.ts tests/integration/playwright-reporter.integration.test.ts tests/unit/adapters/playwright
npm ci   # restore the lockfile's Playwright
```

## 12. Automatic Report Generation

After `onEnd`, the reporter finalizes the dataset and calls `generateReport` with the reporter's options. Generation runs before `onComplete`, so `reporter.getReportResult()` is already set inside the callback. The report lands in `outputDir`, resolved against the directory containing `playwright.config`, not the shell's working directory:

```text
ReportWright report: /path/to/project/reportwright-report/index.html
```

Open that `index.html` in any browser; no server is needed. See [Report Generation](../report-generation.md) for the contents, offline behaviour, and attachment handling.

- **Disable:** set `report: { enabled: false }` to collect the dataset without writing a report, for example when calling `generateReport` yourself.
- **Never fails the run:** a generation problem (an invalid dataset or an unsafe `outputDir`) is logged with `console.error` and the Playwright run's result is unchanged.
- **Inspect the outcome:** when you construct the reporter yourself, `reporter.getReportResult()` returns the `GenerateReportResult` (paths, warnings, summary), and `reporter.getReportError()` returns the error, if any.
- **Safe cleaning:** the previous report is cleaned only if the directory carries ReportWright's `.reportwright` marker. Add `reportwright-report/` to `.gitignore`.

![Test detail with retry history](../images/report-test-detail.png)

## 13. Static Test Discovery

With `discovery.enabled` (the default), the reporter also reads the test files under the discovery root, without executing them, and adds the tests that did not run to the report: tests filtered out by `grep`, `testIgnore` or `testMatch`, tests in projects that were not selected, and tests the run never reached. The reporter discovers only Playwright Test (JavaScript/TypeScript) files by default, because the run cannot execute other frameworks; set `discovery.frameworks: ['playwright', 'pytest']` to also list pytest tests (they then appear as not executed).

- **Root:** `discovery.rootDir` resolved against the config directory, otherwise Playwright's `testDir`: the same root as the execution IDs, so a test that ran and its discovered declaration are one test case.
- **Once, in parallel:** the scan starts in `onBegin` and is awaited before the report is generated. It runs only when report generation is enabled.
- **Never fails the run:** if discovery fails, the report is written from execution data alone, with a `DISCOVERY_FAILED` diagnostic and a console warning.
- **Disable:** `discovery: { enabled: false }` restores the execution-only report.
- **Inspect:** `reporter.getDiscoveryResult()` returns the `DiscoveryResult` (or `undefined` when discovery was disabled or failed). `playwrightAdapter.capabilities.supportsDiscovery` is `true`, and `playwrightAdapter.discovery.discover({ rootDir, config })` runs the same scan without Playwright.

See [Test Discovery](../test-discovery.md) for the supported declarations, configuration, merge rules and diagnostics.
