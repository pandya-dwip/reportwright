# ReportWright

[![npm version](https://img.shields.io/npm/v/reportwright.svg)](https://www.npmjs.com/package/reportwright)
[![npm downloads](https://img.shields.io/npm/dm/reportwright.svg)](https://www.npmjs.com/package/reportwright)
[![CI](https://github.com/pandya-dwip/reportwright/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/pandya-dwip/reportwright/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/pandya-dwip/reportwright.svg)](./LICENSE)
[![Node.js](https://img.shields.io/node/v/reportwright.svg)](https://nodejs.org/)

ReportWright turns test runs into a self-contained HTML report that QA engineers can open straight from disk. It works with **Playwright** (JavaScript/TypeScript) and **pytest** (Python), and it also lists the tests that exist in your code but did not run.

[![ReportWright report overview: pass rate, status breakdown and per-project results](./docs/images/report-overview.png)](./docs/images/report-overview.png)

| Test cases with discovery status                                                                                                                      | Attempt history of a flaky Playwright test                                                                                                   | pytest result with assertion details                                                                                                            |
| :---------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------- |
| [![Test list with executed, not executed and not discovered tests](./docs/images/report-test-discovery.png)](./docs/images/report-test-discovery.png) | [![Test detail with a failed first attempt and a passing retry](./docs/images/report-test-detail.png)](./docs/images/report-test-detail.png) | [![pytest test detail with an assertion error and stack trace](./docs/images/report-pytest-detail.png)](./docs/images/report-pytest-detail.png) |

## Why ReportWright?

- **Offline and self-contained:** a report is one folder (`index.html`, its data, the dashboard script and attachments) that opens without ReportWright installed.
- **No external services:** no account, subscription or upload; ReportWright makes no outbound network requests.
- **Playwright and pytest:** one report format for JavaScript/TypeScript and Python test suites.
- **Tests that did not run:** the report shows what exists in your code, not only what executed.
- **Framework-independent model:** both frameworks produce the same documented dataset (report schema `1.x`), also written to `data/report.json` for your own tooling (`parseReportDocument` reads it back).

## Features

- **Offline report:** open `index.html` from disk or a CI artifact. No server, database, CDN, or network access.
- **Built for analysis:** pass rate and status breakdown, per-project results, full retry history with errors, steps and attachments, failure grouping, and flaky-test detection.
- **Tests that did not run:** static discovery reads your test files (without executing them) and lists tests that were filtered out, skipped, or never reached, with a discovery coverage figure.
- **One report model:** both frameworks feed the same framework-independent data model and dashboard.
- **Local preview:** `npx reportwright preview` serves a generated report at `http://127.0.0.1:41783/`.

| Framework  | Language               | Discovery | Execution results                                      |
| :--------- | :--------------------- | :-------- | :----------------------------------------------------- |
| Playwright | JavaScript, TypeScript | Static    | Collected live by the Playwright reporter              |
| pytest     | Python                 | Static    | Imported from pytest's JUnit XML (`pytest --junitxml`) |

Other frameworks (Jest, Vitest, JUnit, NUnit, xUnit, PHPUnit, RSpec) are not supported.

## Requirements and compatibility

| Component         | Supported                                                                                                 |
| :---------------- | :-------------------------------------------------------------------------------------------------------- |
| Node.js           | 22 or later (`engines: >=22`); CI runs Node 22 and 24 on Linux and Windows, and 26 on Linux               |
| Module formats    | ESM (`import`) and CommonJS (`require`), with TypeScript declarations for both                            |
| Entry points      | `reportwright` (framework-independent, no Playwright needed) and `reportwright/playwright` (the reporter) |
| Playwright        | `@playwright/test >=1.40.0`, an optional peer dependency; ReportWright never bundles it                   |
| pytest            | Any version that writes JUnit XML (`--junitxml`); tested with pytest 9                                    |
| Report schema     | Writes schema `1.1.0`; reads any `1.x` report document                                                    |
| Report viewing    | Any modern browser over `file://`; verified in Chromium                                                   |
| Operating systems | Linux and Windows (tested); macOS (expected, not tested). IDs are stable across OSes                      |

## Installation

```bash
npm install --save-dev reportwright
```

Package page: [reportwright on npm](https://www.npmjs.com/package/reportwright).

Playwright users also need `@playwright/test` (already present in a Playwright project) and import the reporter from `reportwright/playwright`. pytest users and API-only users use the package root, `reportwright`, which needs neither Playwright nor any Python package.

## Quick start: Playwright

Add the reporter to `playwright.config.ts`:

```ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  retries: 1,
  reporter: [
    ['list'],
    ['reportwright/playwright', { title: 'Storefront E2E', projectName: 'storefront' }],
  ],
});
```

Run your tests as usual. The report is written at the end of the run:

```bash
npx playwright test
# ReportWright report: /path/to/project/reportwright-report/index.html
```

See the [Playwright Integration Guide](./docs/integrations/playwright.md) for every option.

## Quick start: pytest

Run pytest with JUnit XML (`xunit1` adds file and line information):

```bash
pytest --junitxml=reports/junit.xml -o junit_family=xunit1 -o junit_logging=system-out
```

Then import the XML and generate the report, for example from `scripts/pytest-report.mjs`:

```js
import { generateReport, importPytestResults } from 'reportwright';

const { dataset, attachmentBodies } = await importPytestResults({
  junitXmlPath: 'reports/junit.xml',
  rootDir: process.cwd(), // pytest's rootdir
  title: 'Users API',
});
const { indexHtmlPath } = await generateReport(dataset, { attachmentBodies });
console.log(`Report: ${indexHtmlPath}`);
```

```bash
node scripts/pytest-report.mjs
```

See [pytest Support](./docs/pytest.md) for supported patterns, parametrized tests, reruns and limitations.

## Opening and sharing the report

Open `reportwright-report/index.html` by double-clicking it, or with `open` (macOS), `xdg-open` (Linux) or `start` (Windows). Keep the whole folder together when sharing it (attachments live next to `index.html`), and add it to `.gitignore`.

On each run ReportWright replaces the output directory, but only if it created that directory. It refuses to write into the project, working or home directory, or any of their parents.

## Previewing reports locally

The report works straight from disk, but you can also serve it over HTTP with the built-in preview server. It only serves files that already exist: it never runs tests and never changes the report.

```bash
npx playwright test          # or generate a pytest report as shown above
npx reportwright preview
```

```text
ReportWright Preview

  Report: ./reportwright-report
  Local:  http://127.0.0.1:41783/

  Press Ctrl+C to stop.
```

Open the printed URL. Press **Ctrl+C** to stop the server and free the port.

| Command                                   | Serves                                               |
| :---------------------------------------- | :--------------------------------------------------- |
| `npx reportwright preview`                | `./reportwright-report` on `http://127.0.0.1:41783/` |
| `npx reportwright preview ./my-report`    | Another report folder (it must contain `index.html`) |
| `npx reportwright preview --port 41800`   | Another port (1-65535)                               |
| `npx reportwright preview --host 0.0.0.0` | All network interfaces (see below)                   |
| `npx reportwright preview --help`         | Usage                                                |

- **Port in use:** if `41783` is taken, the command stops with an error. It never picks another port or touches the other program; choose a free one with `--port`.
- **Network access:** by default the server listens on `127.0.0.1`, so only your computer can open it. `--host 0.0.0.0` makes the report reachable by anyone on your network, without authentication, and the command prints a warning. Reports can contain test names, source file paths, logs and attachments, so use it only on networks you trust.
- Only files inside the report folder are served, with no directory listings; links that point outside the folder are refused.
- Requires Node.js 22 or later, like the rest of the package. Installed locally, the command is also available as `reportwright` in npm scripts.

## Documentation

- [Playwright Integration Guide](./docs/integrations/playwright.md): reporter options, collected data, retries, attachments.
- [pytest Support](./docs/pytest.md): JUnit XML, importing results, discovery patterns, parametrized tests.
- [Test Discovery](./docs/test-discovery.md): what is discovered, configuration, identity and merge rules, diagnostics.
- [Report Generation](./docs/report-generation.md): validation, output structure, attachments, offline behaviour, security.
- [Configuration and core concepts](./docs/architecture/core-infrastructure.md): configuration defaults, stable test IDs, adapters.
- [Data model](./docs/architecture/core-data-model.md): the report dataset and schema versioning.
- [API reference](./docs/api.md): every public export.
- [Changelog](./CHANGELOG.md) and [releasing](./docs/releasing.md).
- [Example Playwright project](./examples/playwright-project/playwright.config.ts).

## Troubleshooting

| Symptom                                                               | Cause and fix                                                                                                                                                              |
| :-------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Refusing to use "…" as the report directory`                         | `outputDir` is (or links to) the project, working or home directory, or one of their parents. Use a dedicated subfolder such as `reportwright-report`.                     |
| `Refusing to clean "…": it was not created by ReportWright`           | The output directory already holds other files. Choose a new `outputDir`, delete the folder, or set `report: { cleanOutputDir: false }`.                                   |
| `…/reportwright/dist/index.js: file must export a single class.`      | The reporter moved: use `['reportwright/playwright', options]` instead of `['reportwright', options]`.                                                                     |
| No report is written after `npx playwright test`                      | Check that `'reportwright/playwright'` is in `reporter` and that `report.enabled` and `enabled` are not `false`. Look for `ReportWright` messages in the console.          |
| pytest tests show no file or line number                              | pytest's default `xunit2` format omits them. Add `-o junit_family=xunit1`.                                                                                                 |
| pytest ran no tests and the report shows only a collection error      | pytest stops when a module fails to import. Fix the import, or pass `--continue-on-collection-errors`.                                                                     |
| Screenshots or traces are missing when the report is opened elsewhere | Attachments are copied next to `index.html`; share the whole folder. With `attachments.mode: 'link'`, files stay in place and only work on the machine that ran the tests. |
| `ReportWright dashboard assets were not found`                        | Only happens when running from a source checkout: run `npm run build`.                                                                                                     |
| The theme choice is not remembered                                    | Some browsers block `localStorage` for `file://` pages. The report still works.                                                                                            |

## Limitations

- Static discovery reads source code without running it. Tests created dynamically (loops over data, `exec`, generated parametrize lists) are reported as diagnostics instead of being guessed.
- Failure grouping matches the error name and first message line. It shows shared symptoms, not proven root causes.
- One report covers one execution of one framework. Combining a Playwright run and a pytest run into one report, and history across runs, are not supported.
- pytest's JUnit XML has no step or attachment data other than captured output, and earlier rerun attempts (pytest-rerunfailures) carry no failure details.

## Development

New to the codebase? [PROJECT.md](./PROJECT.md) explains the architecture, data model, pipelines, security design and contribution guidelines.

```bash
npm install
npm run build          # ESM, CommonJS, declarations, and the dashboard bundle into dist/
npm run typecheck
npm run lint
npm run format:check
npm test               # unit and integration tests; needs a build, Chromium (npx playwright install chromium), and pytest for the pytest suite
npm run check:package  # packs the tarball and checks ESM, CJS, and TypeScript consumers
```

To try an unpublished build in another project: `npm pack`, then `npm install ../reportwright/reportwright-<version>.tgz`.

```text
src/
├── core/         # Data model, configuration, stable IDs, normalization, schema versioning, adapter contracts
├── adapters/     # Playwright reporter, pytest JUnit XML import, adapter registry
├── discovery/    # Static test discovery: scanner, engine, merge, Playwright and pytest adapters
├── generator/    # Validation, serialization, attachments, HTML report generation
├── dashboard/    # Report UI (bundled into dist/dashboard)
└── index.ts      # Public entry point
tests/            # unit/, integration/, fixtures/, helpers/
examples/         # Example Playwright project
docs/             # Guides and architecture notes
```

## Contributing

Bug reports and feature requests go to [GitHub Issues](https://github.com/pandya-dwip/reportwright/issues). For bugs, include the ReportWright, Node.js and Playwright or pytest versions, and any `ReportWright` console messages or report diagnostics.

Before changing code, read [PROJECT.md](./PROJECT.md): it covers the architecture, where code belongs, and the testing and public-API rules a change must follow. Run the checks under [Development](#development) before opening a pull request.

## License

[MIT](./LICENSE)
