# ReportWright

ReportWright is an open-source, Playwright-focused test reporting package designed to help QA engineers discover, explore, analyze, and understand their automated test suites through a modern static reporting dashboard.

> **Development status:** pre-release. Playwright collection (M3), the offline HTML report (M4/M5), static test discovery (M6), and pytest support (M7) are implemented. Other framework adapters are planned.

![ReportWright report overview](./docs/images/report-overview.png)

## Overview

ReportWright produces a self-contained HTML report from your test runs:

- **Offline static report:** open `index.html` straight from disk or a CI artifact. No server, database, CDN, or network access is needed.
- **Built for analysis:** pass rate and status breakdown, per-project results, full retry history with errors, steps, and attachments, failure grouping, and flaky-test detection.
- **Tests that did not run:** static discovery reads your test files (without executing them) and lists the tests that were filtered out, ignored, or never reached, with a discovery coverage figure.
- **Playwright-first, framework-independent core:** the generator works on a neutral data model, so other frameworks plug into the same report.

| Framework  | Language               | Discovery | Execution results                                      |
| :--------- | :--------------------- | :-------- | :----------------------------------------------------- |
| Playwright | JavaScript, TypeScript | Static    | Collected live by the Playwright reporter              |
| pytest     | Python                 | Static    | Imported from pytest's JUnit XML (`pytest --junitxml`) |

Other frameworks (JUnit, NUnit/xUnit, PHPUnit, RSpec, Jest, Vitest) are not supported yet.

## Installation

ReportWright is not yet published to npm. Until then, build it from this repository and install it into your project:

```bash
npm install
npm run build
npm pack                      # creates reportwright-0.1.0.tgz
cd ../your-project
npm install ../reportwright/reportwright-0.1.0.tgz
```

Requirements: Node.js `>= 20` and `@playwright/test >= 1.40` (a peer dependency; ReportWright does not bundle Playwright).

## Playwright Reporter Setup

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  retries: 1,
  reporter: [
    ['list'],
    [
      'reportwright',
      { title: 'Storefront E2E', projectName: 'storefront', outputDir: 'reportwright-report' },
    ],
  ],
});
```

## Generating and Opening the Report

Run your tests as usual:

```bash
npx playwright test
# ReportWright report: /path/to/project/reportwright-report/index.html
```

Open the printed `index.html` by double-clicking it or with `open` (macOS), `xdg-open` (Linux), or `start` (Windows). Keep the whole `reportwright-report/` folder together when sharing it, and add it to `.gitignore`.

To generate a report from your own data, call the API directly:

```ts
import { generateReport } from 'reportwright';

const { indexHtmlPath } = await generateReport(dataset, { outputDir: 'reportwright-report' });
```

Further reading:

- [Playwright Integration Guide](./docs/integrations/playwright.md): reporter options, collected data, automatic generation.
- [Report Generation](./docs/report-generation.md): validation, output structure, attachments, offline behaviour, API, limitations.
- [Test Discovery](./docs/test-discovery.md): what is discovered, configuration, identity and merge rules, diagnostics, limitations.
- [pytest Support](./docs/pytest.md): running pytest with JUnit XML, importing results, supported patterns, parametrized tests.
- [Example Playwright project](./examples/playwright-project/playwright.config.ts)

## Planned Features

- Static discovery for other languages and frameworks.
- Cross-run history and flaky trends.
- Additional framework adapters (`junit`, `nunit`/`xunit`, `phpunit`, `rspec`).

## Technology Stack

- **Language:** TypeScript (strict mode), targeting ESM and CommonJS consumers
- **Runtime:** Node.js (`>=20.0.0`)
- **Bundler:** `tsup`
- **Testing:** `vitest`
- **Linting & Formatting:** `eslint`, `prettier`
- **Initial Target Framework:** Playwright Test (`@playwright/test`)

## Development Setup

1. Ensure Node.js `>=20.0.0` and npm are installed.
2. Install dependencies:

```bash
npm install
```

3. Available development scripts:

```bash
npm run typecheck     # Run TypeScript type checking
npm run lint          # Run ESLint across the repository
npm run format        # Format files with Prettier
npm run format:check  # Check formatting without modifying files
npm run test          # Run unit and integration tests (build first; the report UI test needs Chromium)
npm run test:watch    # Run Vitest in watch mode
npm run build         # Build ESM, CommonJS, and TypeScript declarations into dist/
npm run dev           # Build in watch mode
npm run clean         # Remove build output in dist/
```

## Project Structure

```text
reportwright/
├── src/
│   ├── core/
│   │   ├── adapters/       # Framework adapter contracts
│   │   ├── config/         # Configuration types, defaults, validation, and resolver
│   │   ├── identity/       # Deterministic cross-platform test case IDs
│   │   ├── models/         # Core framework-independent domain models
│   │   ├── normalization/  # Status, duration, and timestamp normalization
│   │   ├── schema/         # Report schema versioning
│   │   └── utils/          # Shared core utilities (planned)
│   ├── adapters/
│   │   ├── playwright/     # Playwright reporter, collector, mappers, and adapter
│   │   ├── pytest/         # pytest adapter: JUnit XML import
│   │   └── registry/       # Explicit framework adapter registry
│   ├── reporter/           # Reporter entry points (planned)
│   ├── discovery/          # Static test discovery: scanner, engine, merge
│   │   └── adapters/       # Discovery adapters (Playwright JS/TS, pytest)
│   ├── generator/          # Validation, serialization, assets, and HTML report generation
│   ├── dashboard/          # Report UI (bundled into dist/dashboard)
│   │   ├── components/
│   │   ├── pages/
│   │   ├── styles/
│   │   └── scripts/
│   └── index.ts            # Public package entry point
├── tests/
│   ├── unit/               # Unit tests
│   ├── integration/        # Playwright integration tests
│   ├── fixtures/           # Test fixtures
│   └── helpers/            # Sample projects used by integration tests
├── examples/
│   └── playwright-project/ # Example Playwright configuration and specs
└── docs/                   # Architecture and integration documentation
```

## License

This project is licensed under the [MIT License](./LICENSE).
