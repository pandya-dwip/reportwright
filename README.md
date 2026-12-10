# ReportWright

ReportWright is an open-source, Playwright-focused test reporting package designed to help QA engineers discover, explore, analyze, and understand their automated test suites through a modern static reporting dashboard.

> **Development Status:** ReportWright is under active development (M3 — Playwright Reporter Integration complete). Core data models, configuration resolution, stable test identity, normalization helpers, adapter registry, and Playwright execution collection are implemented; HTML report generation and dashboard UI are **not yet implemented**.

## Product Vision

ReportWright aims to provide a self-contained, offline-capable reporting experience without requiring a backend server, database, or external hosting service:

- **Offline Static HTML Reports:** Generate portable reports that work directly from disk or CI artifacts.
- **Zero Backend Dependency:** No database, daemon, or external service required.
- **Playwright-First, Extensible Architecture:** Starting with Playwright Test, with an adapter architecture designed for cross-language test discovery and reporting.

## Playwright Integration

ReportWright integrates with `@playwright/test` (`>= 1.40.0`) via `ReportWrightPlaywrightReporter` and `playwrightAdapter` to collect test cases, nested suites, retry attempts, nested steps, errors, attachments, and execution metadata into framework-independent core models in memory.

See the [Playwright Integration Guide](./docs/integrations/playwright.md) and the [example Playwright project](./examples/playwright-project/playwright.config.ts) for configuration and dataset access details.

## Planned Features

The following capabilities are planned for upcoming milestones (not yet implemented):

- Static HTML report generation and offline asset bundling.
- Modern analytics dashboard with light, dark, and system themes.
- Standalone static test case discovery and suite inventory.
- Failure analysis, flakiness tracking, and cross-run comparison.
- Additional framework adapters (`pytest`, `junit`, `nunit`/`xunit`, `phpunit`, `rspec`).

## Technology Stack

- **Language:** TypeScript (strict mode), targeting ESM and CommonJS consumers
- **Runtime:** Node.js (`>=20.0.0`)
- **Bundler:** `tsup`
- **Testing:** `vitest`
- **Linting & Formatting:** `eslint`, `prettier`
- **Initial Target Framework:** Playwright Test (`@playwright/test`)

## Installation Status

ReportWright is not yet published for production use on npm. The package is under active initial development.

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
npm run test          # Run unit tests with Vitest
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
│   │   └── registry/       # Explicit framework adapter registry
│   ├── reporter/           # Reporter entry points (planned)
│   ├── discovery/
│   │   └── adapters/       # Test discovery adapters (planned)
│   ├── generator/          # Static report generator (planned)
│   ├── dashboard/          # Dashboard UI assets (planned)
│   │   ├── components/
│   │   ├── pages/
│   │   ├── styles/
│   │   └── scripts/
│   └── index.ts            # Public package entry point
├── tests/
│   ├── unit/               # Unit tests
│   ├── integration/        # Playwright integration tests
│   └── fixtures/           # Test fixtures
├── examples/
│   └── playwright-project/ # Example Playwright configuration and specs
└── docs/                   # Architecture and integration documentation
```

## License

This project is licensed under the [MIT License](./LICENSE).
