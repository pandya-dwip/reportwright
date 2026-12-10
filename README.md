# ReportWright

ReportWright is an open-source, Playwright-focused test reporting package designed to help QA engineers discover, explore, analyze, and understand their automated test suites through a modern static reporting dashboard.

> **Development Status:** ReportWright is currently in early initial development (M0 — Project Setup). Reporting, test discovery, Playwright integration, and dashboard generation are **not yet implemented**.

## Product Vision

ReportWright aims to provide a self-contained, offline-capable reporting experience without requiring a backend server, database, or external hosting service:

- **Offline Static HTML Reports:** Generate portable reports that work directly from disk or CI artifacts.
- **Zero Backend Dependency:** No database, daemon, or external service required.
- **Playwright-First, Extensible Architecture:** Starting with Playwright Test, with an adapter architecture designed for cross-language test discovery and reporting.

## Planned Features

The following capabilities are planned for upcoming milestones (not yet implemented):

- Modern analytics dashboard with light, dark, and system themes.
- Detailed test execution reports and timeline breakdowns.
- Static test case discovery and suite inventory.
- Failure analysis and grouping.
- Support for screenshots, videos, traces, and other attachments.
- Extensible framework and discovery adapter registry.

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
│   │   ├── config/         # Configuration types and defaults
│   │   ├── models/         # Core domain models (planned)
│   │   ├── normalization/  # Result normalization logic (planned)
│   │   └── utils/          # Shared core utilities (planned)
│   ├── adapters/
│   │   ├── playwright/     # Playwright adapter (planned)
│   │   └── registry/       # Adapter registry (planned)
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
│   ├── integration/        # Integration tests
│   └── fixtures/           # Test fixtures
├── examples/
│   └── playwright-project/ # Example Playwright setup (planned)
└── docs/                   # Project documentation
```

## License

This project is licensed under the [MIT License](./LICENSE).
