# ReportWright: Project Architecture and Engineering Guide

This document explains how ReportWright is designed, why it is built the way it is, and how its subsystems fit together—written for reviewers evaluating the architecture as well as contributors and maintainers. For installing and using the package, see the [README](README.md); for user-facing guides, see [`docs/`](docs/).

Everything described here reflects the code in this repository. Where something is a limitation or only an idea, it is labelled as such.

## Project Snapshot

| Field           | Details                                                                                                                                                |
| :-------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Package**     | [`reportwright` on npm](https://www.npmjs.com/package/reportwright) (`v1.0.0`, MIT)                                                                    |
| **Source & CI** | [GitHub Repository](https://github.com/pandya-dwip/reportwright) · [CI Workflow](https://github.com/pandya-dwip/reportwright/actions/workflows/ci.yml) |
| **Core Stack**  | TypeScript (strict), Node.js `>=22`, Playwright Test (`>=1.40.0` optional peer), pytest (JUnit XML), `@babel/parser`, `@lezer/python`, `tsup`, Vitest  |
| **Outputs**     | Dual ESM/CJS npm library (`reportwright` & `reportwright/playwright`), static offline HTML dashboard (`file://`), `reportwright preview` CLI           |

### Key Engineering Highlights

- **Safe static test discovery:** Parses JS/TS (`@babel/parser`) and Python (`@lezer/python`) test files via AST without importing or executing user code, then merges unexecuted tests with execution results using deterministic SHA-256 IDs (`createStableTestCaseId`).
- **Zero-framework offline dashboard:** Browser UI compiled as a single IIFE + CSS bundle that runs over `file://` with hash routing, embedded JSON, hand-built SVG charts, and DOM construction exclusively via text nodes (no `innerHTML`).
- **Layered security hardening:** Purpose-built XML reader immune to DTD/XXE expansion, strict Content Security Policy (`connect-src 'none'`), HTML-safe JSON escaping, symlink-safe output cleaning and `realpath` containment in `reportwright preview`, and `.txt` neutering for active attachment types.
- **Verified compatibility & scale:** Tested against 6,000-result reports, 40,000-testcase single-line JUnit XML, real Playwright (`1.40.0` typings compatibility job + live CLI), real pytest, Chromium `file://` UI tests, and packed tarball consumer checks across Node 22/24/26 on Linux and Windows.

[![ReportWright report overview: pass rate, status breakdown and per-project results](./docs/images/report-overview.png)](./docs/images/report-overview.png)

| Test discovery & unexecuted inventory                                                                                                                 | Retry attempt history & diagnostics                                                                                                          |
| :---------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------- |
| [![Test list with executed, not executed and not discovered tests](./docs/images/report-test-discovery.png)](./docs/images/report-test-discovery.png) | [![Test detail with a failed first attempt and a passing retry](./docs/images/report-test-detail.png)](./docs/images/report-test-detail.png) |

## Contents

1. [Project overview](#1-project-overview)
2. [Product scope and supported frameworks](#2-product-scope-and-supported-frameworks)
3. [High-level architecture](#3-high-level-architecture)
4. [Repository structure](#4-repository-structure)
5. [Core data model](#5-core-data-model)
6. [Discovery engine](#6-discovery-engine)
7. [Framework integrations](#7-framework-integrations)
8. [Report generation pipeline](#8-report-generation-pipeline)
9. [Dashboard architecture](#9-dashboard-architecture)
10. [Configuration system](#10-configuration-system)
11. [Public API and package design](#11-public-api-and-package-design)
12. [Security architecture](#12-security-architecture)
13. [Testing strategy](#13-testing-strategy)
14. [Build and release process](#14-build-and-release-process)
15. [Design decisions and trade-offs](#15-design-decisions-and-trade-offs)
16. [Current limitations](#16-current-limitations)
17. [Future roadmap (unimplemented)](#17-future-roadmap-unimplemented)
18. [Contribution and development guidelines](#18-contribution-and-development-guidelines)

---

## 1. Project overview

### What ReportWright is

ReportWright is a Node.js (22 or later) library that turns test runs into a self-contained HTML report. It ships as an npm package with two ways into the same pipeline:

- a **Playwright Test reporter** (`reportwright/playwright`) that collects results live during `npx playwright test`;
- an **importer for pytest's JUnit XML** (`importPytestResults` from the framework-independent root, `reportwright`), called from a small Node script after `pytest --junitxml=...`.

It also installs a `reportwright` command whose only subcommand, `preview`, serves a finished report locally (§8.7).

Both produce the same framework-independent dataset, which the generator validates and writes as a static report folder that opens from `file://`.

### The problem it solves

Standard test reports describe what _ran_. They are silent about tests that exist in the code but did not run: tests filtered out by `grep` or `testIgnore`, tests in unselected projects, tests never reached because the run aborted, or Python tests that pytest could not collect. ReportWright adds **static discovery**: it parses the test sources (without executing them), lists every test it can see, and merges that inventory with the execution results. The report can then show executed, unexecuted, and undiscovered tests side by side, with a coverage figure.

The second problem is portability. CI artifacts are often opened on another machine, offline, or from a ZIP file. ReportWright's report needs no server, no CDN, and no network access.

### Design philosophy

| Principle                                    | How it shows up in the code                                                                                                                                                                          |
| :------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Never execute user code outside the test run | Discovery parses source text with `@babel/parser` and `@lezer/python`; nothing is imported, `require`d, or evaluated.                                                                                |
| Never guess                                  | Dynamic test titles, loops, and unresolvable imports produce diagnostics rather than invented tests. Unknown outcomes are `unknown`, not `passed`.                                                   |
| One neutral data model                       | Framework adapters translate into `src/core/models`; the generator and dashboard never see framework-specific types.                                                                                 |
| Problems become data, not crashes            | Malformed XML, unreadable files, missing attachments, and discovery failures become diagnostics or warnings shown in the report. Only invalid configuration and structurally invalid datasets throw. |
| Local-first and offline                      | Output is a folder of static files with a strict Content Security Policy.                                                                                                                            |
| Small runtime footprint                      | Two runtime dependencies (`@babel/parser`, `@lezer/python`), both loaded lazily. Playwright is an optional peer dependency and is never loaded at runtime.                                           |

### Intended users

QA engineers and developers who run Playwright or pytest suites locally or in CI and want to analyse a run: failures, retries, flakiness, attachments, and what did not run.

### Main capabilities

- Live Playwright collection: projects, retries as attempts, nested steps, errors with expected/actual values, attachments, annotations, run metadata.
- pytest JUnit XML import: `xunit1` and `xunit2`, skips, xfail, errors, collection errors, `pytest-rerunfailures` reruns, captured output.
- Static discovery for Playwright (JS/TS) and pytest (Python).
- An offline dashboard with overview, searchable test list, test detail with attempt history, executions, failure grouping, flaky analysis, attachments, and report settings.

### What is different architecturally

Discovery and execution are **separate capabilities joined by a deterministic identity**. A test case ID is a hash of framework, root-relative file path, suite hierarchy, and title (§5.3). Static discovery and execution collection compute it independently from different inputs (an AST versus runtime events or XML), and the merge step matches on it. Nothing else links the two sides, which keeps each side simple and lets either run alone.

---

## 2. Product scope and supported frameworks

| Framework  | Language   | Discovery                           | Execution                 |
| :--------- | :--------- | :---------------------------------- | :------------------------ |
| Playwright | JavaScript | Supported (static, `@babel/parser`) | Supported (live reporter) |
| Playwright | TypeScript | Supported (static, `@babel/parser`) | Supported (live reporter) |
| pytest     | Python     | Supported (static, `@lezer/python`) | JUnit XML import          |

### Three distinct stages

| Stage                    | Input                                                | Output                                                                                         | Code                                                                   |
| :----------------------- | :--------------------------------------------------- | :--------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------- |
| **Static discovery**     | Source files on disk                                 | `TestCase`/`TestSuite` entities with `discoverySource: 'static'` plus a `DiscoveryRun` summary | [`src/discovery/`](src/discovery/)                                     |
| **Execution collection** | Playwright reporter events, or pytest JUnit XML      | A `ReportDataset` with executions, test cases, suites, and results                             | [`src/adapters/`](src/adapters/)                                       |
| **Report generation**    | A `ReportDataset` (optionally merged with discovery) | A report folder with `index.html`, `data/report.json`, assets, attachments                     | [`src/generator/`](src/generator/), [`src/dashboard/`](src/dashboard/) |

The stages are independent. `discoverTests()` can run without any test run. `generateReport()` accepts any valid dataset, including one built by hand. The Playwright reporter and `importPytestResults()` are the two compositions of these stages that ship with the package.

After generation, `npx reportwright preview` can serve the finished folder over local HTTP (§8.7). It is optional, read-only, and not part of any of the three stages.

### Not supported

- **Frameworks:** Jest, Vitest, Mocha, JUnit (Java), NUnit, xUnit, PHPUnit, RSpec, Go, and others. The `FrameworkId` and `TestLanguage` types list some of these names for autocomplete, but there are no adapters for them.
- **pytest execution formats** other than JUnit XML (pytest's JSON plugins, result logs).
- **Combined reports:** one report covers one execution of one framework. Discovery can list tests of both frameworks (`discovery.frameworks`), but Playwright and pytest results are not merged into one execution report.
- **History:** no cross-run storage, trends, or cross-run flakiness.
- **A CLI that runs tests or generates reports:** that is driven through the reporter or the API. The only command, `reportwright preview`, serves a report that already exists (§8.7).
- **`attachments.mode: 'inline'`:** accepted by configuration validation, but the generator falls back to `copy` and records the warning `ATTACHMENT_MODE_UNSUPPORTED`.

---

## 3. High-level architecture

```mermaid
flowchart LR
  subgraph Inputs
    PW["Playwright Test run<br/>(reporter events)"]
    XML["pytest JUnit XML"]
    SRC["Test source files"]
  end

  subgraph Core["src/core"]
    CFG["Configuration<br/>resolveConfig"]
    MODELS["Data model<br/>ReportDataset"]
    ID["Stable identity<br/>createStableTestCaseId"]
    NORM["Normalization<br/>status, duration, timestamp"]
    SCHEMA["Schema version 1.1.0"]
  end

  subgraph Adapters["src/adapters"]
    PWA["Playwright reporter<br/>+ collector + mappers"]
    PYA["pytest importer<br/>XML reader + JUnit converter"]
    REG["AdapterRegistry<br/>(optional)"]
  end

  subgraph Discovery["src/discovery"]
    SCAN["Scanner"]
    ENGINE["discoverTests engine"]
    DPW["Playwright discovery adapter"]
    DPY["pytest discovery adapter"]
    MERGE["mergeDiscoveryResult"]
  end

  subgraph Generator["src/generator"]
    VAL["validateReportDataset"]
    SER["toJsonCompatible<br/>serializeReportDocument"]
    ASSETS["processAttachments"]
    SUM["computeReportSummary<br/>computeFailureGroups"]
    TPL["renderIndexHtml"]
  end

  DASH["Dashboard bundle<br/>dist/dashboard/report.js + report.css"]
  OUT["Report folder<br/>index.html, data/report.json,<br/>assets/, attachments/"]

  PW --> PWA
  XML --> PYA
  SRC --> SCAN --> ENGINE
  ENGINE --> DPW
  ENGINE --> DPY
  CFG --> PWA
  CFG --> PYA
  CFG --> ENGINE
  PWA --> MODELS
  PYA --> MODELS
  ID --> PWA
  ID --> PYA
  ID --> ENGINE
  NORM --> PWA
  NORM --> PYA
  ENGINE --> MERGE
  MODELS --> MERGE
  MERGE --> VAL --> SER --> ASSETS --> SUM --> TPL --> OUT
  DASH --> OUT
  REG -. "registers" .-> PWA
  REG -. "registers" .-> PYA
```

### How the components communicate

Communication is plain function calls over immutable data; there is no event bus, plugin loader, or global state.

| Component                                                                   | Responsibility                                                                                                   | Talks to                                                                                           |
| :-------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------- |
| **Configuration** (`src/core/config`)                                       | Validates user options and fills defaults into a frozen `ReportWrightConfig`.                                    | Everything takes a resolved config.                                                                |
| **Core data model** (`src/core/models`)                                     | TypeScript interfaces only; the contract between adapters, discovery, generator, and dashboard.                  | Imported as types everywhere.                                                                      |
| **Identity** (`src/core/identity`)                                          | Root-relative path normalization and the deterministic test case ID.                                             | Collectors, the JUnit converter, the discovery engine.                                             |
| **Normalization** (`src/core/normalization`)                                | Maps framework status strings to `TestStatus`; converts durations and timestamps.                                | Adapters.                                                                                          |
| **Adapter registry** (`src/adapters/registry`)                              | An explicit, opt-in container for `TestFrameworkAdapter` objects.                                                | Nothing in the built-in pipeline depends on it; the reporter registers itself if given a registry. |
| **Discovery engine** (`src/discovery/discover.ts`)                          | Scans, classifies, reads, and parses files through per-framework adapters, then builds entities with stable IDs. | Scanner, glob matcher, discovery adapters, identity.                                               |
| **Execution collection** (`src/adapters/playwright`, `src/adapters/pytest`) | Builds a `ReportDataset` from framework output.                                                                  | Core, discovery (to merge), generator (the reporter calls it).                                     |
| **Dataset merging** (`src/discovery/merge.ts`)                              | Joins discovery results into an execution dataset by test case ID.                                               | Called by the reporter and the pytest importer.                                                    |
| **Validation** (`src/generator/validate.ts`)                                | Structural and referential checks; errors block generation, warnings are shown in the report.                    | `generateReport`, `parseReportDocument`.                                                           |
| **Serialization** (`src/generator/serialize.ts`)                            | JSON-safe deep copy with warnings, HTML-safe escaping, document parse/serialize.                                 | `generateReport`.                                                                                  |
| **Attachment management** (`src/generator/assets.ts`)                       | Copies, writes, or links attachment files into the report and records each one's availability.                   | `generateReport`.                                                                                  |
| **HTML generation** (`src/generator/template.ts`, `generate.ts`)            | Writes the static shell with embedded data, assets, and the output marker.                                       | Filesystem.                                                                                        |
| **Dashboard** (`src/dashboard`)                                             | Browser code bundled to one IIFE script and one stylesheet; renders the embedded document.                       | Reads the `<script id="reportwright-data">` JSON block only.                                       |

### Dependency direction

The import graph is layered and acyclic:

```text
core            -> (nothing outside core)
discovery       -> core
generator       -> core
adapters/*      -> core, discovery, generator, registry
preview         -> generator/template.ts (CSP), discovery/scanner.ts (isInside)
cli             -> preview, core/version.ts
dashboard       -> core (types), generator/summary.ts and generator/types.ts (types)
src/index.ts    -> all framework-independent public modules (never adapters/playwright)
src/playwright.ts -> adapters/playwright
```

The dashboard is compiled separately for the browser. It imports `isFlakyResult` and `isDiscoveredTestCase` at runtime from `generator/summary.ts`, so that module must stay free of Node.js imports.

---

## 4. Repository structure

```text
src/
├── index.ts                 Public entry point `reportwright` (framework-independent)
├── playwright.ts            Public entry point `reportwright/playwright` (reporter and adapter)
├── core/                    Framework-independent foundation
│   ├── models/              Data model interfaces
│   ├── config/              Types, defaults, validation, resolution
│   ├── identity/            Path normalization, stable test IDs
│   ├── normalization/       Status, duration, timestamp
│   ├── schema/              Report schema version and compatibility
│   ├── adapters/            TestFrameworkAdapter contract (types only)
│   └── version.ts           REPORTWRIGHT_VERSION stamped into reports
├── adapters/
│   ├── playwright/          Reporter, collector, mappers, TestFrameworkAdapter
│   ├── pytest/              XML reader, JUnit converter, importer, TestFrameworkAdapter
│   └── registry/            AdapterRegistry and its errors
├── discovery/               Scanner, glob matcher, engine, merge, discovery adapters
│   └── adapters/            playwright.ts (Babel), pytest.ts (Lezer)
├── generator/               Validation, serialization, attachments, summary, HTML template
├── preview/server.ts        Static HTTP server for a finished report (node:http only)
├── cli/                     The `reportwright` command (package bin): index.ts, main.ts, preview.ts
└── dashboard/               Browser UI (own tsconfig, built as an IIFE bundle)
    ├── components/          Reusable view pieces (badges, cards, charts, steps, errors, attachments)
    ├── pages/               One module per route
    ├── scripts/             DOM builder, router, data index, formatting, theme
    └── styles/report.css
tests/
├── unit/                    Mirrors src/ by area
├── integration/             Real Playwright, real pytest, real browser, large inputs
├── fixtures/report-dataset.ts   Synthetic dataset builder (buildDataset)
└── helpers/                 Temp projects and a sample Playwright project runner
scripts/check-package.mjs    Packs the tarball and checks ESM, CJS, and TypeScript consumers
examples/playwright-project/ Example configuration and specs
docs/                        User guides, architecture notes, API reference, release docs
.github/workflows/ci.yml     CI workflow
```

### Directory responsibilities

| Directory                  | Responsibility                   | Belongs here                                                            | Does not belong here                                                     | Depends on                                                                                  |
| :------------------------- | :------------------------------- | :---------------------------------------------------------------------- | :----------------------------------------------------------------------- | :------------------------------------------------------------------------------------------ |
| `src/core/models`          | The data contract.               | Interfaces and type aliases, documented field by field.                 | Runtime code, framework-specific fields (use `metadata`).                | Nothing.                                                                                    |
| `src/core/config`          | Configuration.                   | Option types, defaults, validation, merge rules.                        | Framework behaviour based on options (that lives in the consumer).       | `core/models` types.                                                                        |
| `src/core/identity`        | Identity.                        | Pure functions; any change changes every ID and needs a major version.  | Framework-specific title rules.                                          | `node:crypto`.                                                                              |
| `src/core/normalization`   | Value normalization.             | Framework-neutral maps; adapters pass overrides.                        | Framework knowledge beyond common synonyms.                              | Models.                                                                                     |
| `src/core/schema`          | Report schema version.           | The version constant and compatibility check.                           | Validation logic (that is in the generator).                             | Models.                                                                                     |
| `src/core/adapters`        | Adapter contracts.               | Types only.                                                             | Implementations.                                                         | Config, models.                                                                             |
| `src/adapters/<framework>` | One framework's execution side.  | Mapping from framework output to the core model; framework diagnostics. | Generic report logic, dashboard code.                                    | Core, discovery, generator.                                                                 |
| `src/adapters/registry`    | Optional adapter container.      | Registration, lookup, capability filtering.                             | Pipeline orchestration.                                                  | Core contracts.                                                                             |
| `src/discovery`            | Framework-independent discovery. | Scanning, exclusion, engine, merge.                                     | Language parsing (adapters do that).                                     | Core.                                                                                       |
| `src/discovery/adapters`   | One parser per framework.        | Turning one file into a declaration tree.                               | File I/O beyond `context.readFile`, ID construction.                     | Parser libraries (loaded lazily).                                                           |
| `src/generator`            | Report generation.               | Validation, serialization, attachment I/O, summary metrics, HTML shell. | Framework knowledge.                                                     | Core.                                                                                       |
| `src/dashboard`            | Report UI.                       | Rendering the `ReportDocument`.                                         | Node.js APIs; anything requiring a server.                               | Core and generator types; `generator/summary.ts`.                                           |
| `src/preview`              | Serving a finished report.       | Request-path resolution, MIME types, HTTP responses, binding the port.  | Generating, modifying, or validating report content.                     | `node:http`, `node:fs`; `generator/template.ts` (CSP), `discovery/scanner.ts` (`isInside`). |
| `src/cli`                  | The command line.                | Argument parsing, terminal output, exit codes, signal handling.         | Logic another entry point could need (put it in a module the CLI calls). | `src/preview`, `core/version.ts`. Never `src/index.ts` or Playwright.                       |

---

## 5. Core data model

The model lives in [`src/core/models/`](src/core/models/) and is described field by field in [Core Data Model](docs/architecture/core-data-model.md). This section explains the relationships and the rules behind them.

```mermaid
erDiagram
  ReportDataset ||--|| ReportMetadata : metadata
  ReportDataset ||--o{ TestExecution : executions
  ReportDataset ||--o{ TestCase : testCases
  ReportDataset ||--o{ TestSuite : suites
  ReportDataset ||--o{ TestResult : results
  ReportDataset |o--o| DiscoveryRun : discovery
  ReportDataset ||--o{ GlobalExecutionError : globalErrors
  ReportDataset ||--o{ CollectionDiagnostic : diagnostics
  TestExecution ||--o{ TestResult : resultIds
  TestCase ||--o{ TestResult : testCaseId
  TestSuite ||--o{ TestSuite : childSuiteIds
  TestSuite ||--o{ TestCase : testCaseIds
  TestCase |o--o| DiscoveryMetadata : discovery
  TestResult ||--|{ TestAttempt : attempts
  TestAttempt ||--o{ TestStep : steps
  TestStep ||--o{ TestStep : steps
  TestAttempt ||--o{ ErrorInfo : errors
  TestAttempt ||--o{ Attachment : attachments
```

### 5.1 Entities

| Entity              | Represents                                                                           | Key fields                                                                                                                                                              |
| :------------------ | :----------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TestCase`          | A logical test as declared in source, independent of any run, browser, or project.   | `id`, `title`, `fullTitle`, `relativeFilePath`, `suiteHierarchy`, `framework`, `language`, `tags`, `sourceLocation`, `discovery`                                        |
| `TestSuite`         | A grouping node: a file, a `describe` block, or a Python class.                      | `id`, `parentSuiteId`, `childSuiteIds`, `testCaseIds`                                                                                                                   |
| `TestExecution`     | One run: when, where, with what.                                                     | `startedAt`, `durationMs`, `framework`, `runtime`, `operatingSystem`, `environment` (CI, branch, commit), `browsers`, `metadata` (workers, retries, shard), `resultIds` |
| `TestResult`        | The outcome of one test case in one execution context (for Playwright, one project). | `testCaseId`, `executionId`, `projectName`, `status`, `rawStatus`, `retryCount`, `attempts`                                                                             |
| `TestAttempt`       | One try, including retries. Owns all evidence.                                       | `attemptNumber` (1-based), `status`, `errors`, `steps`, `attachments`, `workerIndex`                                                                                    |
| `TestStep`          | A nested step (`test.step`, a Playwright API call, a hook).                          | `title`, `category`, `status`, `error`, `steps`                                                                                                                         |
| `Attachment`        | Metadata for a screenshot, video, trace, log, or other file.                         | `id`, `name`, `type`, `contentType`, `filePath`, `sizeBytes`                                                                                                            |
| `ReportMetadata`    | Identity of the report.                                                              | `reportId`, `reportTitle`, `projectName`, `packageVersion`, `generatedAt`, `schemaVersion`, `executionIds`                                                              |
| `ReportDataset`     | The root aggregate.                                                                  | All of the above, plus `globalErrors`, `diagnostics`, and the optional `discovery` run.                                                                                 |
| `DiscoveryMetadata` | Per test case: how it was found.                                                     | `discoverySource` (`static`, `execution`, `hybrid`), `adapterId`, `externalId`, `sourceAvailable`                                                                       |
| `DiscoveryRun`      | Per report: what discovery did.                                                      | `rootDir`, `scope`, `adapters`, `summary` (file and test counts), `diagnostics`, `omittedDiagnostics`                                                                   |

### 5.2 Ownership and references

- The dataset holds flat arrays. Relationships are **ID references**, not nesting, except for attempts (owned by a result), steps (owned by an attempt, recursively), and attachments/errors (owned by an attempt).
- **Evidence belongs to attempts.** Errors, steps, and attachments are never stored on `TestResult`, so the full history of every retry is kept. A result is a summary over its attempts.
- `TestCase` is shared across projects and browsers; `TestResult` is not. A Playwright test that runs in two projects is one `TestCase` with two `TestResult`s.
- `validateReportDataset` enforces referential integrity: unknown `testCaseId` or suite references, duplicate IDs, suite cycles, and invalid statuses are errors.
- Every interface has an optional `metadata: ExtensibleMetadata` (`Record<string, unknown>`). Framework-specific data goes there (for example `playwrightTestId`, `junitClassname`, `parameterId`, `annotations`), so the core interfaces do not grow per framework.

### 5.3 Stable IDs

`createStableTestCaseId` ([`src/core/identity/stable-id.ts`](src/core/identity/stable-id.ts)) builds:

```text
canonical = JSON.stringify([framework, normalizedRelativePath, trimmedSuiteHierarchy, fullTitle, (location?)])
id        = "tc_" + first 24 hex chars of sha256(canonical)
```

- **Inputs:** framework ID, root-relative file path (normalized to POSIX form by `normalizeRelativePath`, which rejects absolute and escaping paths), suite titles from outermost to innermost, and the full title. Callers build `fullTitle` as `[...suiteHierarchy, title].join(' > ')`.
- **Excluded on purpose:** project, browser, execution ID, report ID, operating system. The same test therefore has the same ID on every machine and in every run.
- **Disambiguation:** when two tests in the same file have identical hierarchy and title, the second one is hashed with its `{ line, column }` added. The discovery engine (`DUPLICATE_TEST_DEFINITION`) and the Playwright collector apply the same rule.
- **Root directory matters:** IDs use paths relative to a root. Discovery and execution must agree on that root, or nothing matches (§6.7).

Suite IDs are also deterministic but come from different sources: static suites hash `['static', framework, file, titlePath]`, Playwright suites derive from Playwright's suite title path, and pytest suites from the JUnit file and class path. Suites are not matched across sources; the merge step keeps only the static suites needed to place discovered-only tests (§6.7).

### 5.4 Retries

A retry is an additional `TestAttempt` on the same `TestResult`:

- `attempts` is ordered by `attemptNumber` (1-based); `retryCount` is `attempts.length - 1`.
- The result's `status` is the **final attempt's status**. `durationMs` is the sum over attempts.
- **Flaky** is derived, not stored: `isFlakyResult` is true when the final status is `passed` and an earlier attempt failed, timed out, or was interrupted.
- For pytest, earlier rerun entries carry no outcome in the XML, so they become `status: 'unknown'`, `rawStatus: 'rerun'` (§7.2).

### 5.5 Status normalization

`TestStatus` is a closed union:

| Status            | Meaning                                                                    |
| :---------------- | :------------------------------------------------------------------------- |
| `passed`          | Passed.                                                                    |
| `failed`          | Failed, including errors and unexpected passes of tests marked as failing. |
| `skipped`         | Skipped or ignored.                                                        |
| `timedOut`        | Exceeded a timeout.                                                        |
| `interrupted`     | Aborted or cancelled.                                                      |
| `expectedFailure` | Failed as expected (`test.fail()`, `pytest.xfail`).                        |
| `unknown`         | No reliable outcome. Never presented as passed.                            |

`normalizeStatus(raw, overrides?)` maps common synonyms (`pass`, `error`, `xfail`, `timed_out`, `cancelled`, …) case-insensitively and preserves the original string as `rawStatus`. Adapters apply framework rules before or instead of the generic map. For example, Playwright's `failed` with `expectedStatus: 'failed'` becomes `expectedFailure`, and `passed` with `expectedStatus: 'failed'` becomes `failed` with `metadata.unexpectedPass: true`.

Report metrics use these statuses consistently (`computeReportSummary`):

- **Pass rate** = `(passed + expectedFailure) / (total results - skipped)`, or `null` when the denominator is 0.
- **Overall status** = `interrupted` if any result was interrupted; otherwise `failed` if any result failed or timed out, or any global error exists; otherwise `empty` with no results; otherwise `passed`.

### 5.6 Schema versioning

`CURRENT_REPORT_SCHEMA_VERSION` is `1.1.0` (1.1.0 added the optional `ReportDataset.discovery`). `isCompatibleSchemaVersion` accepts any `X.Y.Z` with the same major version, so `parseReportDocument` reads 1.0.0 documents; a test covers this. Adding an optional field is a minor schema bump; removing or changing the meaning of a field is a major bump, which makes older readers reject newer documents.

---

## 6. Discovery engine

User-facing behaviour is documented in [Test Discovery](docs/test-discovery.md) and [pytest Support](docs/pytest.md). This section covers the implementation.

### 6.1 Pipeline

```mermaid
flowchart TD
  A["discoverTests(options)"] --> B["resolveConfig + choose adapters<br/>(discoveryAdapters, discovery.frameworks, discovery.languages)"]
  B --> C["scanDirectory<br/>real root, no symlink traversal,<br/>exclude globs, skip output dir and report folders"]
  C --> D["Classify each file by adapter.languageOf(path)<br/>unsupported / out of scope / candidate"]
  D --> E["readSourceFile<br/>max 2 MiB, NUL sniff, UTF-8<br/>(8 files in parallel)"]
  E --> F["adapter.discoverFile(input, context)<br/>parse only, never evaluate"]
  F --> G["buildFileEntities<br/>TestCase + TestSuite with stable IDs"]
  G --> H["DiscoveryResult<br/>testCases, suites, summary, diagnostics"]
  H --> I["mergeDiscoveryResult(dataset, result)"]
  X["Execution dataset<br/>(reporter or JUnit import)"] --> I
  I --> J["Merged ReportDataset<br/>static, execution, hybrid test cases"]
```

### 6.2 Filesystem scanning

[`src/discovery/scanner.ts`](src/discovery/scanner.ts):

- Resolves the root with `fs.realpath`, then walks it **iteratively** with an explicit stack, so deep directory trees cannot overflow the call stack. Problems are diagnostics: `ROOT_NOT_FOUND`, `ROOT_NOT_A_DIRECTORY`, `ROOT_NOT_READABLE`, `DIRECTORY_READ_ERROR`.
- Uses `readdir({ withFileTypes: true })` and treats only real files and directories as candidates. Results are sorted by relative path, so output is deterministic.
- **Symlinks are never followed.** A link whose target is inside the root is already reached through its real path; a link pointing outside would escape the root. Not following links also rules out cycles and duplicate files. Links pointing outside the root are reported as `SYMLINK_OUTSIDE_ROOT` (info).
- Skips any subdirectory containing the `.reportwright` marker (a generated report), and the configured `outputDir`.

### 6.3 Exclusions and scope

- Exclusion globs are `exclude` (global, default `DEFAULT_EXCLUDES`) plus `discovery.exclude`, matched against root-relative POSIX paths by a small glob compiler ([`src/discovery/glob.ts`](src/discovery/glob.ts): `**`, `*`, `?`, `{a,b}`, `[...]`). A `ponytail:` comment marks it for replacement by `path.matchesGlob` once that API is stable in every supported Node release (it was added as experimental in 22.5).
- `discovery.scope: 'workspace'` (the default) inspects every file a discovery adapter claims. `'paths'` additionally requires a `discovery.testMatch` match.
- Each adapter decides from the path alone whether a file is in its language (`languageOf`). Files no adapter claims are counted as unsupported; common other languages (`.java`, `.cs`, `.rb`, …) are summarised in one `UNSUPPORTED_LANGUAGE` diagnostic.

### 6.4 Static parsing and why nothing is executed

Adapters receive the file text and must only parse it. Importing a test file would run its top-level code: network calls, database setup, environment mutation, or anything a malicious repository contains. It would also need the project's dependencies, a configured runtime (Node for TS/JS, a Python interpreter for pytest), and framework configuration. Static parsing has none of these costs or risks, works on any machine that has Node.js, and is fast enough to run in parallel with the test run.

The cost is precision: anything decided at runtime cannot be seen (§6.6).

| Adapter                                                                                         | Parser                                                                                                          | What it recognises                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| :---------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `playwrightDiscoveryAdapter` ([`adapters/playwright.ts`](src/discovery/adapters/playwright.ts)) | `@babel/parser` (`typescript`, `jsx`, and `decorators-legacy` plugins chosen by extension; loaded on first use) | Calls that resolve to `test` from `@playwright/test`: direct imports, aliases, namespace imports, `require`, `test.extend()`, `mergeTests()`, and relative fixture modules (followed up to 8 levels, including `.js` → `.ts` emitted-extension mapping). `test.describe` variants, modifiers (`skip`, `fixme`, `fail`, `only`, `serial`, `parallel`), tags from titles and `tag` options. Calls through `vitest`, `@jest/globals`, `node:test`, `bun:test`, or `mocha` are ignored. |
| `pytestDiscoveryAdapter` ([`adapters/pytest.ts`](src/discovery/adapters/pytest.ts))             | `@lezer/python` (pure JavaScript; loaded on first use)                                                          | `test_*.py` / `*_test.py`; `test*` functions (incl. `async`); `Test*` classes and nesting; `unittest.TestCase` subclasses; same-file inheritance; markers and `pytestmark` (with aliases), where `skip`, `skipif`, `xfail`, and `parametrize` become modifiers and other markers become tags; `__test__ = False`; classes with `__init__` are not collected.                                                                                                                        |

Adapters return a tree of `StaticSuiteDefinition` / `StaticTestDefinition` with **literal titles only**. Fixture modules referenced by imports are read through `context.readFile`, which only returns files inside the discovery root or base directory and never executes them.

### 6.5 Test identity in discovery

The engine, not the adapter, builds entities (`buildFileEntities`). For each test it computes `fullTitle = [...hierarchy, title].join(' > ')` and `createStableTestCaseId({ framework, relativeFilePath, suiteHierarchy, fullTitle })`, which is exactly what execution collection computes. Each file gets a file-level suite (`metadata.kind: 'file'`); titled groups become child suites (`kind: 'suite'`). Discovered tests carry `discovery: { discoverySource: 'static', adapterId, discoveredAt, sourceAvailable: true }` and their modifiers in `discovery.metadata.modifiers`.

### 6.6 Diagnostics and dynamic tests

Diagnostics (`DiscoveryDiagnostic`: code, severity, message, file, location, adapter) are capped at 50 per code; the rest are counted in `omittedDiagnostics`, so a pathological repository cannot flood the report.

| Origin             | Codes                                                                                                                                                                           |
| :----------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Scanner            | `ROOT_NOT_FOUND`, `ROOT_NOT_A_DIRECTORY`, `ROOT_NOT_READABLE`, `DIRECTORY_READ_ERROR`, `SYMLINK_OUTSIDE_ROOT`                                                                   |
| Engine             | `FILE_TOO_LARGE`, `BINARY_FILE`, `FILE_READ_ERROR`, `ADAPTER_ERROR`, `DUPLICATE_TEST_DEFINITION`, `UNSUPPORTED_LANGUAGE`                                                        |
| Playwright adapter | `PARSE_ERROR`, `DYNAMIC_DECLARATION`, `DYNAMIC_TEST_TITLE`, `DYNAMIC_SUITE_TITLE`, `INVALID_TEST_TITLE`, `UNRESOLVED_TEST_IMPORT`, `UNSUPPORTED_DECLARATION`, `ANALYSIS_FAILED` |
| pytest adapter     | `PARSE_ERROR`, `DYNAMIC_DECLARATION`, `SHADOWED_TEST_DEFINITION`, `PYTEST_CLASS_NOT_COLLECTED`, `INHERITED_TESTS_UNRESOLVED`                                                    |
| Merge              | `IDENTITY_CONFLICT`, `NO_IDENTITY_MATCHES`                                                                                                                                      |

Tests declared in loops, behind helper functions, with computed titles, or (in Python) inside `if`/`for`/`try` blocks are reported and left out. If they run, they appear from execution data with `discoverySource: 'execution'` ("Not discovered" in the dashboard). An adapter that throws on a file is contained: that file becomes `ADAPTER_ERROR` and discovery continues.

### 6.7 Merging discovery with execution

[`mergeDiscoveryResult`](src/discovery/merge.ts) returns a new dataset:

| Case                                           | Result                                                                                                        |
| :--------------------------------------------- | :------------------------------------------------------------------------------------------------------------ |
| Same ID, same `fullTitle` and file             | Execution record kept; gains `discoverySource: 'hybrid'` and missing file, location, and tags from discovery. |
| Same ID, different title or file               | Execution record kept unchanged; `IDENTITY_CONFLICT` warning.                                                 |
| Discovered only                                | Added with no results: **not executed**, never passed or skipped.                                             |
| Executed only                                  | Kept with `discoverySource: 'execution'`.                                                                     |
| Nothing matched although both sides have tests | `NO_IDENTITY_MATCHES`, which almost always means discovery and execution used different roots.                |

Only static suites on the path to a discovered-only test are added, so no test is listed twice. Results, attempts, and executions are never modified. The `DiscoveryRun` (without the absolute `rootPath`) is stored as `dataset.discovery`.

pytest adds one step before merging: `expandParametrizedTests` replaces a discovered function `test_x` with the executed instances `test_x[...]` found in the XML (§7.2).

---

## 7. Framework integrations

### How a framework plugs in

A framework integration has up to three parts: a **static discovery adapter** used by the discovery engine, an **execution entry point** that builds a dataset, and an optional **`TestFrameworkAdapter`** object for the registry. Only the first two are on the built-in path.

```mermaid
flowchart TB
  subgraph Contracts["Contracts (src/core/adapters, src/discovery/types.ts)"]
    SDA["StaticDiscoveryAdapter<br/>languageOf(path)<br/>discoverFile(input, context)"]
    TFA["TestFrameworkAdapter<br/>capabilities<br/>discovery.discover()<br/>execution.normalizeExecution()"]
  end

  subgraph Playwright["Playwright integration"]
    PDA["playwrightDiscoveryAdapter"]
    PREP["ReportWrightPlaywrightReporter<br/>+ PlaywrightCollector"]
    PADP["playwrightAdapter"]
  end

  subgraph Pytest["pytest integration"]
    YDA["pytestDiscoveryAdapter"]
    YIMP["importPytestResults<br/>+ convertPytestJUnit"]
    YADP["pytestAdapter"]
  end

  ENGINE["discoverTests engine"]
  MERGE["mergeDiscoveryResult"]
  GEN["generateReport"]
  REG["AdapterRegistry (opt-in)"]

  PDA -. implements .-> SDA
  YDA -. implements .-> SDA
  PADP -. implements .-> TFA
  YADP -. implements .-> TFA
  ENGINE --> PDA
  ENGINE --> YDA
  PREP --> ENGINE
  YIMP --> ENGINE
  PREP --> MERGE
  YIMP --> MERGE
  MERGE --> GEN
  PADP --> REG
  YADP --> REG
  PADP -. wraps .-> PREP
  YADP -. wraps .-> YIMP
```

### What is shared and what is framework-specific

| Shared (framework-independent)                                           | Framework-specific                                             |
| :----------------------------------------------------------------------- | :------------------------------------------------------------- |
| Data model, configuration, identity, normalization                       | How results are obtained (reporter events vs XML)              |
| Discovery engine, scanner, exclusions, merge                             | The source parser and its recognised patterns                  |
| Validation, serialization, attachments, HTML, dashboard                  | Status rules (expected status, xfail, reruns, teardown errors) |
| The adapter contracts (`TestFrameworkAdapter`, `StaticDiscoveryAdapter`) | Framework metadata stored in `metadata` fields                 |

### 7.1 Playwright

Code: [`src/adapters/playwright/`](src/adapters/playwright/). User guide: [Playwright Integration](docs/integrations/playwright.md).

#### Reporter lifecycle

`ReportWrightPlaywrightReporter` ([`reporter.ts`](src/adapters/playwright/reporter.ts)) implements Playwright's `Reporter` interface and is the default export of `reportwright/playwright` ([`src/playwright.ts`](src/playwright.ts)), so `reporter: [['reportwright/playwright', options]]` works. It is not exported from the package root (§11.1). It delegates every event to a `PlaywrightCollector`.

| Playwright hook             | ReportWright behaviour                                                                                                                                                                                                                                                                                 |
| :-------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| constructor                 | `resolveConfig(options)` (throws `ConfigValidationError` early); optional registry registration.                                                                                                                                                                                                       |
| `printsToStdio()`           | Returns `false`, so Playwright's terminal reporters stay active.                                                                                                                                                                                                                                       |
| `onBegin(config, suite)`    | Records the config directory; the collector fixes the identity root (`discovery.rootDir` resolved against the config directory, else Playwright's `rootDir`) and registers the whole suite tree. **Starts static discovery in the background** when `report.enabled` and `discovery.enabled` are true. |
| `onTestBegin`               | Opens a pending attempt keyed by test and retry.                                                                                                                                                                                                                                                       |
| `onStepBegin` / `onStepEnd` | Tracks top-level steps; full step trees are read from `result.steps` at test end.                                                                                                                                                                                                                      |
| `onTestEnd`                 | Maps the attempt (status, errors, steps, attachments); duplicate end events are ignored with `DUPLICATE_TEST_END_EVENT`.                                                                                                                                                                               |
| `onError`                   | Records a `GlobalExecutionError` with worker and project.                                                                                                                                                                                                                                              |
| `onEnd` / `onExit`          | `finalizeRun`: finalizes the dataset once, awaits discovery, merges it, generates the report, prints its path, then calls `onComplete(dataset)`.                                                                                                                                                       |

Report generation errors are caught and logged, and stay available through `getReportError()`. **A reporting problem never fails the test run.** A discovery failure adds a `DISCOVERY_FAILED` diagnostic and the report is still generated from execution data.

#### Event collection and mapping

The collector ([`collector.ts`](src/adapters/playwright/collector.ts)) keeps mutable state during the run and produces a frozen `PlaywrightExecutionDataset` (a `ReportDataset` plus `execution` and `executionStatus`) in `finalize()`. Mapping is split into small pure modules under [`mapper/`](src/adapters/playwright/mapper/):

| Mapper                 | Produces                                                                                                                                                                                                  |
| :--------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test-mapper.ts`       | `TestCase` (title, `describe` hierarchy, root-relative path, language from extension, tags, location), suite skeletons with deterministic IDs.                                                            |
| `attempt-mapper.ts`    | `TestAttempt` with worker index, timing, errors, steps, attachments.                                                                                                                                      |
| `status-mapper.ts`     | Attempt status from `status` + `expectedStatus` (§5.5).                                                                                                                                                   |
| `result-mapper.ts`     | `TestResult` from ordered attempts: final status, summed duration, `retryCount`, metadata (`playwrightTestId`, `expectedStatus`, `outcome`, `repeatEachIndex`, `unexpectedPass`).                         |
| `step-mapper.ts`       | Recursive `TestStep` trees; timed-out steps are recognised from their error message.                                                                                                                      |
| `error-mapper.ts`      | `ErrorInfo`, with `expected`/`actual` extracted from `Expected:`/`Received:` lines and root-relative locations.                                                                                           |
| `attachment-mapper.ts` | `Attachment` metadata plus in-memory bodies (for `body` attachments); type inference from name and content type; `includeScreenshots`/`includeVideos`/`includeTraces`; `maxFileSizeBytes`.                |
| `metadata-mapper.ts`   | `TestExecution`: OS, Node runtime, CI detection (`CI`, GitHub Actions, GitLab variables), branch and commit, browsers from `project.use` (never guessed from project names), workers, max retries, shard. |

**Tests, suites, and projects.** One logical `TestCase` per test regardless of project. One `TestResult` per Playwright test object, which is per project (and per `repeatEach` index). Duplicate titles within a project are disambiguated by location, the same rule as discovery.

**Attachments.** Files referenced by `path` stay on disk until generation copies them; `body` buffers are kept in a side map (`getAttachmentBodies()`) that is passed to `generateReport` as `attachmentBodies`, not stored in the dataset.

**Playwright versions.** The peer range is `>=1.40.0`. Reporter API members added after 1.40 (`TestCase.tags` 1.42, `Suite.type` 1.44, `TestError.cause` 1.49, `TestResult.annotations` 1.52, `FullConfig.tags` 1.57, `TestStep.subtitle` 1.63, `FullConfig.filteredProjects` 1.64, and the `FullProject` and `WorkerInfo` type exports) are read only through [`compat.ts`](src/adapters/playwright/compat.ts), which types each one as possibly absent and supplies the fallback: suite type from depth, tags from `@`-tokens in titles, attempt annotations from `TestCase.annotations`, all projects when `filteredProjects` is missing. Mappers never touch those members directly; `tsconfig.playwright-compat.json` type-checks the reporter alone, and CI runs it against the 1.40.0 typings.

#### Discovery integration

Discovery starts in `onBegin` and runs concurrently with the tests. Its root is the collector's identity root, and it only uses `playwrightDiscoveryAdapter` unless `discovery.frameworks` is set, because a Playwright run cannot execute pytest tests. The result is awaited in `finalizeRun` and merged before generation.

#### `playwrightAdapter`

[`adapter.ts`](src/adapters/playwright/adapter.ts) exposes the same logic through the generic `TestFrameworkAdapter` contract. `execution.normalizeExecution` takes a snapshot (`{ config, suite, fullResult? }`) and replays `onTestEnd` for every recorded result; `discovery.discover` runs `discoverTests` with the Playwright adapter. These exist for programmatic use; the reporter does not go through them.

### 7.2 pytest

Code: [`src/adapters/pytest/`](src/adapters/pytest/), [`src/discovery/adapters/pytest.ts`](src/discovery/adapters/pytest.ts). User guide: [pytest Support](docs/pytest.md).

#### Import pipeline

`importPytestResults(options)` ([`import.ts`](src/adapters/pytest/import.ts)):

1. Resolves config; `rootDir` defaults to `process.cwd()` and must be pytest's rootdir, because XML paths are relative to it.
2. Reads `junitXmlPath` (relative to `rootDir`) or takes `junitXml`. A missing file is `JUNIT_FILE_NOT_FOUND`, not an exception; the file's mtime is the fallback run timestamp. Only passing neither option throws (`TypeError`).
3. Runs static discovery on `rootDir` with only the pytest adapter (unless `discovery.frameworks` is set). Failure becomes `DISCOVERY_FAILED`.
4. Converts the XML with `convertPytestJUnit`, using discovered files and a memoized file-existence check to resolve class paths.
5. Builds the dataset (`exec_pytest_<uuid>`, `rep_pytest_<uuid>` unless given), expands parametrized tests, and merges discovery.
6. Returns `{ dataset, attachmentBodies, discovery? }`; captured output travels in `attachmentBodies`.

#### XML parsing and security

[`xml.ts`](src/adapters/pytest/xml.ts) is a purpose-built, non-validating XML reader. No XML dependency is used, which removes the class of entity-expansion and external-entity vulnerabilities common in general-purpose parsers.

- Supports elements, attributes, text, CDATA, comments, processing instructions, the five predefined entities, and numeric character references.
- A `DOCTYPE` is skipped; **DTD entities are never expanded** and external resources are never loaded. A reference to any other entity is an error.
- Nesting deeper than 256 levels is refused, which protects the recursive walk over the tree.
- Errors return the **partial tree** parsed so far plus a message and line, so a truncated report (pytest killed mid-write) still imports every complete `<testcase>`; unclosed test cases are dropped.
- Parsing is linear: line numbers are tracked incrementally with a cached next-newline position. pytest writes the file on a single line, which made a naive line counter quadratic.

#### Status mapping

| JUnit element                       | `rawStatus` | `status`          |
| :---------------------------------- | :---------- | :---------------- |
| none                                | `passed`    | `passed`          |
| `<failure>` (incl. strict XPASS)    | `failed`    | `failed`          |
| `<error>` (setup/teardown)          | `error`     | `failed`          |
| `<skipped type="pytest.skip">`      | `skipped`   | `skipped`         |
| `<skipped type="pytest.xfail">`     | `xfail`     | `expectedFailure` |
| earlier rerun entry with no outcome | `rerun`     | `unknown`         |

Skip and xfail reasons and `<properties>` become `metadata.annotations` on the attempt; `<system-out>`/`<system-err>` become `stdout`/`stderr` log attachments, with ANSI colour codes and empty "Captured" headers removed. A `<testcase classname="">` with an error is a **collection error**: it becomes a global error plus `PYTEST_COLLECTION_ERROR`, not a test. A teardown error written as a second `<testcase>` after a failure is merged into the same attempt.

#### Parametrization and retries

pytest names each parameter set `test_x[...]`; the source declares one `test_x`. Parameter IDs depend on runtime values, so they cannot be known statically. Each executed instance becomes its own test case (with `metadata.parameterId`). `expandParametrizedTests` then replaces a discovered `test_x` with its executed instances, so they count as discovered and executed. A function with no executed instance stays one unexecuted test. Matching is by file, class path, and the exact text before `[`; nothing else is merged.

Each repeated `<testcase>` with the same identity is a further attempt (as written by `pytest-rerunfailures`). Earlier entries carry no failure data in the XML, so they become `unknown`/`rerun` and `JUNIT_RERUN_WITHOUT_DETAILS` is reported.

#### Identity matching

The converter derives `relativeFilePath` and the class hierarchy from `classname`:

1. With `xunit1`, the `file` attribute gives the path directly; the class path is the rest of `classname`.
2. Otherwise, the longest prefix of the dotted path that is a known or existing `.py` file under `rootDir` wins.
3. Otherwise, trailing `Test*` segments are taken as classes (pytest's default `python_classes`) and `PYTEST_FILE_INFERRED` is reported.

It then calls `createStableTestCaseId` with `framework: 'pytest'`, so executed tests match discovered ones. The pytest node ID (`file::Class::test`) is stored as `discovery.externalId` and shown as the framework test ID. `line` attributes are 0-based in pytest and converted to 1-based.

#### JUnit XML limitations

JUnit XML carries no per-test start times, steps, attachments other than captured output, Python or pytest versions, markers of executed tests, or failure details of earlier reruns. It also does not distinguish a passing `xfail(strict=False)` from a normal pass. The execution's OS is recorded as `unknown` and the runtime as `Python`. Markers come from discovery when it ran (the merge copies tags into test cases that have none).

#### `pytestAdapter`

[`adapter.ts`](src/adapters/pytest/adapter.ts) wraps the converter and discovery in a `TestFrameworkAdapter` (`rawData` is the XML string or `{ junitXml, rootDir }`). As with Playwright, it exists for programmatic use; `importPytestResults` is the main path.

---

## 8. Report generation pipeline

User-facing detail: [Report Generation](docs/report-generation.md).

```mermaid
sequenceDiagram
  autonumber
  participant Caller as Reporter or user script
  participant Gen as generateReport
  participant Val as validateReportDataset
  participant Ser as serialize.ts
  participant FS as Filesystem
  participant Assets as processAttachments
  participant Sum as summary.ts
  participant Tpl as template.ts

  Caller->>Gen: dataset, options (config, baseDir, attachmentBodies)
  Gen->>Gen: resolveConfig(options)
  Gen->>Val: validate(dataset)
  Val-->>Gen: errors and warnings
  alt errors present
    Gen-->>Caller: throw ReportValidationError (nothing written)
  end
  Gen->>Ser: toJsonCompatible(dataset)
  Ser-->>Gen: JSON-safe copy and lossy-conversion warnings
  Gen->>FS: load dist/dashboard report.js and report.css
  Gen->>FS: prepareOutputDir (protected paths, marker check, clean)
  Gen->>Assets: results, outputDir, attachment config, bodies
  Assets->>FS: copy files or write bodies (exclusive create)
  Assets-->>Gen: rewritten results, assets map, warnings
  Gen->>Sum: computeReportSummary and computeFailureGroups
  Sum-->>Gen: summary and failure groups
  Gen->>Ser: serializeReportDocument(document)
  Gen->>Tpl: renderIndexHtml(title, theme, escaped JSON)
  Gen->>FS: write data/report.json, assets, README.txt, .reportwright, index.html
  Gen-->>Caller: outputDir, indexHtmlPath, dataJsonPath, warnings, summary
```

### 8.1 Validation

`validateReportDataset(unknown)` ([`validate.ts`](src/generator/validate.ts)) accepts `unknown` so it can guard both in-memory datasets and JSON read back from disk. **Errors** block generation: missing or duplicate IDs, unknown references, invalid statuses or frameworks, invalid attempt numbering, suite cycles, invalid metadata, an incompatible schema version, a malformed `discovery` object. **Warnings** go into the report: duplicate references (also de-duplicated by `prepareDataset`), retry count mismatches, invalid optional timestamps or durations, duplicate attachment IDs, missing descriptive fields.

### 8.2 Serialization and JSON compatibility

- `toJsonCompatible` deep-copies the dataset into plain JSON data: `undefined` properties are omitted (never `null`), `Date` becomes an ISO string, non-finite numbers become `null`, `bigint` becomes a string, and functions, symbols, buffers, `Map`/`Set`, and circular references are dropped. **Every lossy conversion is a warning** (`UNSERIALIZABLE_VALUE` with a path), so data loss is visible in the report.
- The `ReportDocument` wraps the dataset with `format: 'reportwright-report'`, `schemaVersion`, generator info, display settings, the attachment `assets` map, the summary, failure groups, and all warnings. It is written once as `data/report.json` and once embedded in `index.html`.
- `parseReportDocument` reverses this and rejects foreign formats, incompatible schema versions, and invalid datasets.

### 8.3 Attachments

[`assets.ts`](src/generator/assets.ts) processes every attachment of every attempt and never throws for a single attachment.

| Situation                                                        | Outcome (`ReportAssetInfo.status`)                                                      |
| :--------------------------------------------------------------- | :-------------------------------------------------------------------------------------- |
| File or in-memory body copied into `attachments/`                | `available`, with a report-relative, percent-encoded `href`                             |
| `attachments.mode: 'link'` and a non-active file                 | `linked`: `href` points at the original file (not portable; warns `ATTACHMENTS_LINKED`) |
| `attachments.enabled: false`, or no file and no body             | `metadata-only`                                                                         |
| File no longer exists                                            | `missing`                                                                               |
| Larger than `maxFileSizeBytes`                                   | `too-large`                                                                             |
| Unreadable, invalid path, copy failure, other drive in link mode | `failed`                                                                                |

Details that matter when changing this code:

- **Names:** the base name is NFKC-normalized, reduced to `[A-Za-z0-9._-]`, stripped of leading and trailing dots and dashes, and capped at 80 characters; collisions get `-2`, `-3`, … (case-insensitive). Files are created with `COPYFILE_EXCL` / flag `wx`, so an existing file is never overwritten, and the destination is checked to be inside the attachments directory.
- **Active content:** `.html`, `.svg`, `.xml`, `.js` and matching content types are stored with an extra `.txt` extension and never linked in place, so opening them cannot run script.
- **De-duplication:** the same source file or body is copied once and shared.
- **Previews:** text-like attachments get an inline `previewText` of up to 64 KiB each, within an 8 MiB budget per report.
- **Containment:** `attachments.outputDir` must be relative and inside the report directory.

### 8.4 Output directory safety

`prepareOutputDir` in [`generate.ts`](src/generator/generate.ts):

- Refuses an `outputDir` that is the filesystem root, the working directory, `baseDir`, or the home directory, or a parent of any of them. Both literal and **real (symlink-resolved) paths** are compared, so a symlink or junction pointing at a protected directory is refused too.
- With `report.cleanOutputDir` (default `true`), deletes the directory only if it is empty or contains the `.reportwright` marker that a previous run wrote; otherwise it throws with an explanation.
- Writes the marker on every run, which also lets the discovery scanner skip report folders.

### 8.5 HTML and embedded data

`renderIndexHtml` writes a static shell: CSP and `referrer` meta tags, the stylesheet link, an empty `#app`, a `<script id="reportwright-data" type="application/json">` block, and `<script src="assets/js/report.js">`. The JSON is escaped by `escapeJsonForHtml` (`<`, `>`, `&`, U+2028, U+2029 as `\uXXXX`), so data can never close the script element. The title is HTML-escaped. A `type="application/json"` block is never executed by the browser.

The dashboard assets are read from `dist/dashboard/` next to the built module, or from the repository's `dist/dashboard` when running from source. Running from source therefore requires `npm run build` first.

### 8.6 Offline execution

The report needs nothing beyond its folder:

- data is embedded (no `fetch`, which browsers block on `file://`);
- the script is a classic IIFE, not an ES module (module scripts are blocked on `file://` by CORS);
- routing uses the URL hash;
- the CSP sets `connect-src 'none'` and allows only `'self'` scripts, styles, and media.

Output layout:

```text
reportwright-report/
├── index.html
├── data/report.json
├── assets/css/report.css
├── assets/js/report.js
├── attachments/          (only when attachments were copied)
├── README.txt
└── .reportwright         (marker)
```

### 8.7 Local preview server

`npx reportwright preview [dir] [--port N] [--host H]` serves a finished report folder over HTTP. It is a separate, read-only step after generation: it never runs tests, never regenerates or writes files, and does not need the test project (only the report folder).

| Piece                                            | Role                                                                                                                                                                 |
| :----------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`src/cli/index.ts`](src/cli/index.ts)           | Bin entry (`#!/usr/bin/env node`), built to `dist/cli.js` (ESM only). Sets `process.exitCode` from `runCli`.                                                         |
| [`src/cli/main.ts`](src/cli/main.ts)             | Command dispatch, `--help`, `--version`, usage errors (exit 2). SIGINT/SIGTERM handlers are registered with `once`, so a second Ctrl+C ends the process immediately. |
| [`src/cli/preview.ts`](src/cli/preview.ts)       | `node:util` `parseArgs` (strict; duplicates, extra positionals, unknown options rejected), port and host validation, terminal output, network-exposure warning.      |
| [`src/preview/server.ts`](src/preview/server.ts) | `resolveReportRoot`, `resolveRequestPath`, MIME map, `startPreviewServer` (`node:http`, no framework).                                                               |

Defaults: directory `./reportwright-report` (relative to the working directory), host `127.0.0.1`, port `41783`. Exit codes: 0 after a clean stop or `--help`, 1 for runtime errors (missing report, port in use), 2 for usage errors.

**Lifecycle.** Parse arguments, then real-path the report folder and require a regular `index.html` inside it, then bind with `listen({ exclusive: true })`, and only then print the URL. A bind failure (`EADDRINUSE`, `EACCES`, `EADDRNOTAVAIL`) becomes a message suggesting `--port`; the server never retries another port and never touches the process holding it. On SIGINT/SIGTERM it calls `server.close()` and `closeAllConnections()`, so keep-alive connections cannot hold the port, and the process ends naturally with exit code 0. Unexpected errors are not caught: they print a stack trace and exit 1. Errors while serving a single request are logged to stderr and answered with a 500.

**Request resolution.** Only `GET` and `HEAD` (others: 405). The query string is ignored; dashboard routes live in the URL hash, which browsers never send, so a refresh or direct link always requests `/`. `/` maps to `index.html`; no other directory is served or listed. Each path segment is percent-decoded on its own. Malformed escapes, NUL, encoded or literal `/` and `\`, `:` (Windows drives and alternate data streams), `.` and `..` are rejected with 400 before the file system is touched; names starting with a dot (such as the `.reportwright` marker) are 404. The joined path must be inside the root lexically, and then **its `realpath` must be inside the root's `realpath`**, so a symbolic link or junction inside the report cannot expose files outside it, and Windows case-insensitivity and separators are handled by the OS rather than by string checks. Link-mode attachment hrefs that point outside the report (`../...`) therefore do not load when previewed (the browser normalizes them to a path inside the report, which is 404); they still work from `file://`.

**Responses.** Content types from a fixed extension map (unknown: `application/octet-stream`), with `X-Content-Type-Options: nosniff`. `index.html` is sent with the report's CSP as a header; every other response gets the same policy plus `sandbox`, so an attachment opened directly can never run script in the preview origin. Error bodies are plain text and name the request path, never a path on disk. `Cache-Control: no-cache` so a regenerated report shows up on refresh.

---

## 9. Dashboard architecture

Code: [`src/dashboard/`](src/dashboard/). The dashboard is framework-free TypeScript compiled by tsup into `dist/dashboard/report.js` (IIFE, minified, ES2020) and `report.css`, using its own [`tsconfig.json`](src/dashboard/tsconfig.json) with DOM libraries and no Node types.

### 9.1 Boot and data access

`main.ts` → `boot()`:

1. `loadDocument()` parses the embedded JSON block.
2. Applies the theme preference (§9.5).
3. `buildIndex(doc)` builds lookup tables once: test case entries with their results, worst status, flakiness, discovery flag, search text, projects and browsers; maps of results, suites, and executions by ID; a flat attachment list; and the sets of projects, browsers, tags, languages, and frameworks used by filters. Pages never rescan the dataset.
4. `mount()` renders the shell (header with run status and theme toggle, sidebar, main area) and re-renders the main area on every `hashchange`.

A page that throws is replaced by an error banner; a document that cannot be loaded shows a banner instead of a blank page.

### 9.2 Routing

Hash routing ([`scripts/router.ts`](src/dashboard/scripts/router.ts)): `#/<page>/<id>?<query>`. `hrefFor(path, query)` builds links; `replaceQuery` updates filters with `history.replaceState` (wrapped in `try`, because some browsers restrict it on `file://`) without re-rendering, so inputs keep focus. Filter state therefore lives in the URL and survives reloads and sharing.

### 9.3 Pages

| Route           | Page                | Content                                                                                                                                                                                                                                                                                                                                                                              |
| :-------------- | :------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `#/overview`    | Overview            | Run status, pass rate, status donut, totals, duration, flaky count, discovery coverage, noteworthy results, results by project and browser.                                                                                                                                                                                                                                          |
| `#/tests`       | Test Cases          | Paginated table (50 rows per page). Filters: search (`q`), `status` (including `notPassed`, `flaky`, `notExecuted`), `project`, `browser`, `tag`, `language`, `framework`, `discovery` (`discovered`, `executed`, `unexecuted`, `notDiscovered`); sort by file, status (worst first), or duration. With `report.includePassedTests: false` the default status filter is `notPassed`. |
| `#/test/<id>`   | Test Details        | Test information (IDs, framework test ID, location, tags, discovery state), one section per result (project), attempt history with errors, steps, annotations, and attachments. `result` and `attempt` query parameters select what is open. A discovered-only test explains why it has no result.                                                                                   |
| `#/executions`  | Test Executions     | Execution metadata (runtime, OS, CI, branch, commit, workers, retries, shard, browsers) and results by project.                                                                                                                                                                                                                                                                      |
| `#/failures`    | Failures & Analysis | Status KPIs, run (global) errors, failure groups (by error name and first message line, with a note that this is a heuristic), flaky results. Groups render 50 at a time and results 100 at a time behind **Show more**.                                                                                                                                                             |
| `#/attachments` | Attachments         | Paginated (40 per page), filter by `type`, `availability`, and search; previews for images, video, and text.                                                                                                                                                                                                                                                                         |
| `#/settings`    | Report Settings     | Report and generator metadata, schema version, theme control, discovery scan details (root, scope, adapters, file counts, diagnostics), generation warnings.                                                                                                                                                                                                                         |

### 9.4 Rendering

- `h(tag, props, ...children)` in [`scripts/dom.ts`](src/dashboard/scripts/dom.ts) builds elements with `document.createElement` and inserts all text as **text nodes**. There is no `innerHTML`, no template strings parsed as HTML, and no framework.
- Rendering is synchronous and rebuilds the main area per route. Costly or large pieces are deferred: `lazyDetails` builds a `<details>` body on first open (steps, error details), lists are paginated or capped (`cappedList`), and the index is computed once.
- Charts ([`components/charts.ts`](src/dashboard/components/charts.ts)) are hand-built SVG (`statusDonut`, `statusBar`) with accessible labels; no charting library.
- Styles are one stylesheet with CSS custom properties for both themes. Dynamic sizes are applied through the CSSOM (`setStyle`), which the CSP allows, never through `style` attributes.

### 9.5 Theme

`settings.theme` (`light`, `dark`, `system`) sets the initial `data-theme` in the HTML. The dashboard reads a saved preference from `localStorage` (key `reportwright-theme`), falls back to the configured theme when storage is unavailable on `file://`, and follows OS changes while the preference is `system`.

### 9.6 Security boundaries

The embedded document comes from the generator and is trusted structurally (it is parsed, not re-validated, in the browser). Its **contents** are untrusted: test titles, error messages, attachment names, and annotations can contain anything, including HTML. They are only ever rendered as text. URL attributes (`href`, `src`, `poster`, …) pass through `isSafeUrl`, which accepts only `#…` anchors and plain relative paths and rejects any scheme, protocol-relative URL, or backslash; string `on*` attributes and `style` attributes are dropped; event handlers are attached only as functions. External links open with `rel="noopener noreferrer"`.

---

## 10. Configuration system

Code: [`src/core/config/`](src/core/config/). Reference: [Core Infrastructure §1](docs/architecture/core-infrastructure.md).

### 10.1 Structure and defaults

`ReportWrightUserConfig` is what users pass (all optional); `resolveConfig` returns a frozen `ReportWrightConfig` (all required fields filled).

| Option                                                               | Default                                                                         | Consumed by                                                                                                     |
| :------------------------------------------------------------------- | :------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------- |
| `title`                                                              | `'ReportWright Test Report'`                                                    | Report metadata and page title                                                                                  |
| `projectName`                                                        | `'Default Project'`                                                             | Report metadata, execution                                                                                      |
| `outputDir`                                                          | `'reportwright-report'`                                                         | Generator (relative to `baseDir`); excluded from discovery                                                      |
| `theme`                                                              | `'light'`                                                                       | Initial dashboard theme                                                                                         |
| `report.enabled`                                                     | `true`                                                                          | Reporter: write the HTML report                                                                                 |
| `report.cleanOutputDir`                                              | `true`                                                                          | Generator: replace a previous report                                                                            |
| `report.includePassedTests`                                          | `true`                                                                          | Dashboard: default status filter only; passed tests are always in the data                                      |
| `attachments.enabled`                                                | `true`                                                                          | Generator                                                                                                       |
| `attachments.mode`                                                   | `'copy'`                                                                        | Generator (`'link'` supported; `'inline'` falls back to copy)                                                   |
| `attachments.outputDir`                                              | `'attachments'`                                                                 | Generator (inside the report directory)                                                                         |
| `attachments.includeScreenshots` / `includeVideos` / `includeTraces` | `true`                                                                          | Playwright attachment mapper                                                                                    |
| `attachments.maxFileSizeBytes`                                       | unset (no limit)                                                                | Playwright mapper (flag) and generator (`too-large`)                                                            |
| `discovery.enabled`                                                  | `true`                                                                          | Reporter, pytest importer                                                                                       |
| `discovery.scope`                                                    | `'workspace'`                                                                   | Discovery engine                                                                                                |
| `discovery.testMatch`                                                | `**/*.spec.*`, `**/*.test.*` (JS/TS extensions), `**/test_*.py`, `**/*_test.py` | Discovery engine, with `scope: 'paths'`                                                                         |
| `discovery.exclude`                                                  | `[]`                                                                            | Added to `exclude` for discovery                                                                                |
| `discovery.rootDir`                                                  | unset                                                                           | Reporter (relative to the Playwright config directory). Ignored by `importPytestResults`, which uses `rootDir`. |
| `discovery.languages` / `discovery.frameworks`                       | unset                                                                           | Adapter selection                                                                                               |
| `exclude`                                                            | `DEFAULT_EXCLUDES`                                                              | Discovery engine                                                                                                |
| `adapter`, `adapters`, `adapterOptions`                              | `'playwright'`, unset, unset                                                    | Validated and passed through; **no built-in code reads them**                                                   |

### 10.2 Override and validation rules

- Nested objects (`report`, `attachments`, `discovery`) merge field by field with defaults.
- **Arrays replace** defaults; they never concatenate. Setting `exclude` drops `DEFAULT_EXCLUDES` unless the user spreads it, which is why `DEFAULT_EXCLUDES` is exported. `discovery.exclude` is the additive alternative.
- Strings are trimmed. Inputs are never mutated; results are frozen.
- `validateConfig` collects every problem before throwing one `ConfigValidationError` with `issues: [{ field, message }]`: non-empty strings, booleans, enum values (`theme`, `attachments.mode`, `discovery.scope`), positive finite `maxFileSizeBytes`, string arrays (`discovery.testMatch` may be empty only when discovery is disabled).

### 10.3 Framework-specific options

The framework entry points extend `ReportWrightUserConfig` instead of adding a separate config file:

| Entry point                  | Extra options                                                           |
| :--------------------------- | :---------------------------------------------------------------------- |
| `PlaywrightReporterOptions`  | `enabled`, `onComplete(dataset)`, `registry`, `executionId`, `reportId` |
| `ImportPytestResultsOptions` | `junitXmlPath`, `junitXml`, `rootDir`, `executionId`, `reportId`        |
| `GenerateReportOptions`      | `baseDir`, `attachmentBodies`                                           |
| `DiscoverTestsOptions`       | `baseDir`, `discoveryAdapters`                                          |

Example, using only supported options:

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';
import { DEFAULT_EXCLUDES } from 'reportwright';

export default defineConfig({
  retries: 1,
  reporter: [
    ['list'],
    [
      'reportwright/playwright',
      {
        title: 'Storefront E2E',
        projectName: 'storefront',
        outputDir: 'reportwright-report',
        theme: 'system',
        report: { includePassedTests: false },
        attachments: { includeVideos: false, maxFileSizeBytes: 50 * 1024 * 1024 },
        discovery: { scope: 'paths', testMatch: ['tests/**/*.spec.ts'] },
        exclude: [...DEFAULT_EXCLUDES, '**/generated/**'],
      },
    ],
  ],
});
```

---

## 11. Public API and package design

### 11.1 Entry points and exports

The package has **two entry points**:

| Import path               | Source                                   | Contents                                                                                                                                                 |
| :------------------------ | :--------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reportwright`            | [`src/index.ts`](src/index.ts)           | Everything framework-independent, including the pytest importer. No default export. Its declarations never reference `@playwright/test`.                 |
| `reportwright/playwright` | [`src/playwright.ts`](src/playwright.ts) | `default` / `ReportWrightPlaywrightReporter`, `createPlaywrightReporter`, `playwrightAdapter`, `registerPlaywrightAdapter`, and the `Playwright*` types. |

Why the split: the reporter's types extend Playwright's (`Reporter`, `TestCase`, `FullConfig`, …). While they were exported from the root, every TypeScript consumer resolved `@playwright/test/reporter` and pytest-only projects failed to compile without `skipLibCheck`. Now only `playwright.d.ts` imports Playwright types, and `check:package` compiles a root consumer with full library checking and no Playwright installed. The pytest importer stays in the root because it has no external type dependencies. `playwrightDiscoveryAdapter` also stays in the root: it parses source text and does not use the Playwright package. In the unpublished 0.x development builds the reporter was the root's default export; see [docs/api.md](docs/api.md#development-builds-0x).

Every runtime export of both entry points is listed in [docs/api.md](docs/api.md) and pinned by [`tests/unit/public-api.test.ts`](tests/unit/public-api.test.ts). Root exports are grouped as:

| Group                           | Exports                                                                                                                                                                                                                                                                                                   |
| :------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Playwright discovery            | `playwrightDiscoveryAdapter` (the reporter is in `reportwright/playwright`)                                                                                                                                                                                                                               |
| pytest                          | `importPytestResults`, `pytestAdapter`, `registerPytestAdapter`, `pytestDiscoveryAdapter`                                                                                                                                                                                                                 |
| Generation                      | `generateReport`, `validateReportDataset`, `serializeReportDocument`, `parseReportDocument`, `toJsonCompatible`, `escapeJsonForHtml`, `computeReportSummary`, `computeFailureGroups`, `isFlakyResult`, `isDiscoveredTestCase`, `REPORT_DOCUMENT_FORMAT`, `ReportValidationError`, `ReportGenerationError` |
| Discovery                       | `discoverTests`, `mergeDiscoveryResult`                                                                                                                                                                                                                                                                   |
| Configuration                   | `resolveConfig`, `validateConfig`, `DEFAULT_CONFIG`, `DEFAULT_EXCLUDES`, `ConfigValidationError`                                                                                                                                                                                                          |
| Identity, normalization, schema | `createStableTestCaseId`, `createCanonicalTestIdentity`, `normalizeRelativePath`, `normalizeStatus`, `normalizeTimestamp`, `normalizeDurationMs`, `calculateDurationMs`, `CURRENT_REPORT_SCHEMA_VERSION`, `isCompatibleSchemaVersion`, `createReportMetadata`                                             |
| Registry                        | `AdapterRegistry`, `createAdapterRegistry`, `DuplicateAdapterError`, `AdapterNotFoundError`, `InvalidAdapterError`                                                                                                                                                                                        |
| Package                         | `PACKAGE_NAME`, `getPackageIdentity`                                                                                                                                                                                                                                                                      |

All model, config, and option types are exported as types. Internal helpers (for example `expandParametrizedTests`, `convertPytestJUnit`, `parseXml`, `processAttachments`, `BUILT_IN_DISCOVERY_ADAPTERS`) are not exported.

A custom pipeline uses only public APIs:

```ts
import {
  discoverTests,
  generateReport,
  mergeDiscoveryResult,
  type ReportDataset,
} from 'reportwright';

declare const executionDataset: ReportDataset; // built by your own adapter

const discovery = await discoverTests({ discovery: { rootDir: '.' }, baseDir: process.cwd() });
const merged = mergeDiscoveryResult(executionDataset, discovery);
const { indexHtmlPath, warnings } = await generateReport(merged, {
  outputDir: 'reportwright-report',
});
```

### 11.2 Module formats and declarations

```json
"exports": {
  ".": {
    "import": { "types": "./dist/index.d.ts", "default": "./dist/index.js" },
    "require": { "types": "./dist/index.d.cts", "default": "./dist/index.cjs" }
  },
  "./playwright": {
    "import": { "types": "./dist/playwright.d.ts", "default": "./dist/playwright.js" },
    "require": { "types": "./dist/playwright.d.cts", "default": "./dist/playwright.cjs" }
  }
},
"typesVersions": { "*": { "playwright": ["./dist/playwright.d.ts"] } }
```

tsup builds both entries as ESM (`.js`) and CJS (`.cjs`) with `shims: true`, so `import.meta.url` (used to locate the dashboard assets) also works in CJS. `splitting: true` puts the shared code in one chunk per format (`dist/chunk-*.js`, `dist/chunk-*.cjs`, and `dist/types-*.d.ts` / `.d.cts` for shared declarations), so the reporter and the root use the same copy of every class (`instanceof ConfigValidationError` works across entry points). Each format has its own declaration files. `main`, `module`, and `types` serve older resolvers, and `typesVersions` lets TypeScript's legacy `node10` resolution find `reportwright/playwright`. `scripts/check-package.mjs` verifies all of this against the packed tarball (§13).

### 11.3 Dependencies

| Kind          | Packages                                                                                                                | Notes                                                                                                                                                                                |
| :------------ | :---------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime       | `@babel/parser`, `@lezer/python` (+ `@lezer/lr`, `@lezer/common`, `@lezer/highlight`)                                   | All MIT. Loaded with dynamic `import()` on first discovery of that language, so importing ReportWright does not load them. External in both builds.                                  |
| Optional peer | `@playwright/test >=1.40.0`                                                                                             | Only types are imported (`@playwright/test/reporter`), and only by `reportwright/playwright`; runtime code never loads Playwright. The root needs no Playwright, not even for types. |
| Development   | TypeScript, tsup, Vitest, ESLint (`typescript-eslint` strict type-checked), Prettier, `@types/node`, `@playwright/test` | Not shipped.                                                                                                                                                                         |

### 11.4 Package contents

`bin` maps `reportwright` to `dist/cli.js` (npm creates the `.cmd` shim on Windows; tsup marks the file executable). The CLI bundle includes the preview server and imports only Node built-ins, so it never loads Playwright, Babel or Lezer, and it works for pytest-only installs. `files` limits the tarball to `dist/`, `README.md`, `CHANGELOG.md`, `LICENSE` (plus `package.json`): about 426 KB packed, 1.8 MB unpacked (26 files), of which about 1 MB is source maps with embedded sources. `prepack` runs a clean build, so `npm pack` and `npm publish` always ship fresh output.

---

## 12. Security architecture

ReportWright processes untrusted input on three fronts: **source files** (possibly from an untrusted repository), **test output** (titles, messages, attachments, XML), and **the generated report** (opened in a browser). The protections are layered, and each has a regression test.

| Threat                           | Protection                                                                                                                                                                                                                            | Where                                           |
| :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------- |
| Running untrusted code           | Discovery parses text only; never `import`, `require`, `eval`, or a Python interpreter. Parsers are pure JavaScript.                                                                                                                  | `src/discovery/adapters/*`                      |
| Reading outside the project      | Scanner walks the real root only; `context.readFile` returns files only inside the discovery root or base directory (checked on real paths).                                                                                          | `scanner.ts`, `discover.ts`                     |
| Symlink tricks                   | Scanner never follows links; links outside the root are reported. Output directory checks compare real paths.                                                                                                                         | `scanner.ts`, `generate.ts`                     |
| Resource exhaustion in discovery | Files over 2 MiB skipped; binary files skipped (NUL bytes in the first 8,000); 8 concurrent reads; 50 diagnostics per code; iterative directory walk; relative-import resolution depth 8.                                             | `scanner.ts`, `discover.ts`, Playwright adapter |
| XML attacks                      | Custom reader: no DTD entity expansion, no external entities, nesting capped at 256, linear-time parsing, partial results on malformed input.                                                                                         | `xml.ts`                                        |
| Destroying user files            | Output directory may not be or contain the root, working, base, or home directory (literal and real paths); cleaning only with the `.reportwright` marker; attachments created with exclusive flags inside the attachments directory. | `generate.ts`, `assets.ts`                      |
| Malicious attachment names       | Sanitized base names, enforced containment, collision-safe numbering.                                                                                                                                                                 | `assets.ts`                                     |
| Script in attachments            | Active content (HTML, SVG, XML, JS) stored as `.txt` and never linked in place.                                                                                                                                                       | `assets.ts`                                     |
| XSS via test data                | Data embedded with `escapeJsonForHtml` in a JSON script block; title HTML-escaped; dashboard renders text nodes only, filters URL attributes, drops string event and style attributes.                                                | `serialize.ts`, `template.ts`, `dom.ts`         |
| Remote content and exfiltration  | CSP: `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`, plus `referrer: no-referrer`.   | `template.ts`                                   |
| Preview server path escape       | Per-segment decoding; malformed, NUL, separator, `:`, `.`/`..` segments refused; dot-files hidden; lexical and real-path containment; no directory listing; GET/HEAD only.                                                            | `preview/server.ts`                             |
| Preview network exposure         | Binds `127.0.0.1` by default; any other host must be given explicitly and prints an exposure warning; no port fallback.                                                                                                               | `cli/preview.ts`                                |
| Script via previewed files       | CSP header on every response; `sandbox` on everything except `index.html`; `nosniff`; fixed MIME map.                                                                                                                                 | `preview/server.ts`                             |
| Large reports                    | Paginated and capped lists, lazy details, preview budget (64 KiB per attachment, 8 MiB total).                                                                                                                                        | Dashboard, `assets.ts`                          |

Known non-protections: there is no size limit on JUnit XML input (the file is read into memory whole), and reports contain absolute paths of test files (`TestCase.filePath`) from the machine that produced them.

---

## 13. Testing strategy

All tests use Vitest ([`vitest.config.ts`](vitest.config.ts): Node environment, `tests/**/*.test.ts`).

| Layer                        | Location                                                                                                    | What it covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| :--------------------------- | :---------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit                         | [`tests/unit/`](tests/unit/)                                                                                | Config, identity, normalization, schema, models, registry, Playwright mappers and reporter lifecycle (with fake Playwright objects), JUnit conversion and XML reader, pytest import, both discovery adapters, scanner, merge, validation, serialization, summary, public API surface, version sync with `package.json`.                                                                                                                                                                                                                                   |
| Real Playwright              | `tests/integration/playwright-reporter.integration.test.ts`                                                 | Runs the Playwright CLI on a generated project with the **built** reporter (`dist/playwright.cjs` and `dist/playwright.js`, the `reportwright/playwright` entry): complete dataset, failures, timeouts, step errors.                                                                                                                                                                                                                                                                                                                                      |
| Minimum Playwright           | `tests/integration/playwright-compat.integration.test.ts`, `tests/unit/adapters/playwright/compat.test.ts`  | A browserless CommonJS run under whichever `@playwright/test` is installed: run completes, recorded framework version, one identity per test (matches discovery), describe hierarchy, title tags, annotations, steps, retries. The unit test removes post-1.40 members from typed fakes to exercise each fallback.                                                                                                                                                                                                                                        |
| Real pytest                  | `tests/integration/pytest.integration.test.ts`                                                              | Runs real pytest (`RW_PYTHON`, else `python`, else `python3`), imports `xunit1` and `xunit2` reports, checks every outcome, identity matching including parametrized and nested tests, and the rendered report. Skipped when pytest is not installed.                                                                                                                                                                                                                                                                                                     |
| Discovery against a real run | `tests/integration/discovery.integration.test.ts`                                                           | Discovery merged with a real Playwright run; identity agreement; diagnostics; dashboard filters.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Browser over `file://`       | `tests/integration/report-ui.integration.test.ts`                                                           | Chromium opens the generated report from disk: navigation, search and filters, attempt history, steps, attachment previews, failure groups, theme, small screens, **no network requests and no console errors**, malicious titles rendered inert, large-report responsiveness.                                                                                                                                                                                                                                                                            |
| Preview server and CLI       | `tests/unit/cli/preview-args.test.ts`, `tests/integration/preview.integration.test.ts`                      | Argument parsing and errors, HTTP responses and content types, `HEAD`, 404/405, traversal (plain, encoded, backslash, malformed, NUL, junction outside the root), port in use, clean stop and port release.                                                                                                                                                                                                                                                                                                                                               |
| Preview in a browser         | `tests/integration/preview-browser.integration.test.ts`                                                     | Runs the **built** `dist/cli.js` as a child process on a report whose project was deleted; Chromium navigates, filters, refreshes, opens attachments; no failed requests or console errors; SIGTERM exits 0 and frees the port (POSIX only: Windows has no catchable SIGTERM).                                                                                                                                                                                                                                                                            |
| Generation and security      | `tests/integration/report-generation.integration.test.ts`                                                   | Output structure, invalid datasets write nothing, embedded data cannot break out, attachment outcomes, link mode, unsafe and symlinked output directories, marker-based cleaning, 6,000-result performance.                                                                                                                                                                                                                                                                                                                                               |
| Performance                  | `discovery-performance.integration.test.ts`, the large tests above, XML linear-time test in `junit.test.ts` | Thousands of discovered files (first and second run timings), 6,000-result generation, 40,000-testcase single-line XML, large dashboard. Bounds are generous to tolerate slow CI.                                                                                                                                                                                                                                                                                                                                                                         |
| Package consumers            | `scripts/check-package.mjs` (`npm run check:package`)                                                       | Installs the packed tarball into a temporary project. **Without Playwright:** only `playwright.d.(c)ts` reference Playwright; ESM and CJS imports of both entry points; a real JUnit import and `generateReport`; the `reportwright` bin and `preview` serving that report; strict TypeScript for the root (`nodenext`, `node16` `.cts`, `bundler`, `node10`) with no `skipLibCheck`. **With Playwright:** the same TypeScript checks for `reportwright/playwright`, and a real `npx playwright test` using `reporter: [['reportwright/playwright', …]]`. |

Security fixes are expected to come with a test that fails without the fix (examples: symlinked `outputDir`, XML nesting depth, malicious titles, attachment path escapes).

### Running tests

```bash
npm install
npx playwright install chromium   # for browser and Playwright integration tests
python -m pip install pytest      # optional locally; the pytest suite skips without it
npm run build                     # integration tests use dist/ and the dashboard bundle
npm test                          # all unit and integration tests
npx vitest run tests/unit         # unit tests only
npm run check:package             # consumer checks against the packed tarball
```

**Windows and Git Bash.** Run the tests from a working directory whose drive letter is upper case (PowerShell and cmd always give one; in Git Bash use `cd /D/repo`, not `cd /d/repo`). With a lower-case drive (`d:\repo`), every test file fails with "Vitest failed to find the runner" / "Cannot read properties of undefined (reading 'config')". This is a Vitest bug, not a ReportWright one: it reproduces in an empty project with only `vitest` installed (4.1.12 and 5.1.2), and no Vitest configuration avoids it. Vitest's worker loads Vitest from the launch path (`file:///d:/…/node_modules/vitest/…`), while the test file's `import 'vitest'` is resolved from the file's real path (`file:///D:/…`). Node's ESM loader treats the two URLs as different modules, so the test file registers its suites with a second, empty copy of Vitest's runner state. Related upstream report: [vitest#5251](https://github.com/vitest-dev/vitest/issues/5251).

### CI

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on pushes to `master` and pull requests: Node 22 and 24 on Ubuntu and Windows, plus Node 26 on Ubuntu (Node 20 is not supported; `engines` is `>=22`). Each job installs dependencies, installs pytest (failing if it is missing so the pytest suite cannot silently skip), installs Chromium, runs lint and format checks (once, on Node 24 / Ubuntu), builds, type-checks, runs all tests, and runs the package checks. A separate `playwright-minimum` job (Node 22, Ubuntu) builds with the lockfile's Playwright, replaces it with exactly `@playwright/test@1.40.0` (`npm install --no-save`, then asserts the installed versions), type-checks the reporter against those typings (`tsconfig.playwright-compat.json`), and runs the browserless reporter tests: `playwright-compat` and `playwright-reporter` integration tests and the Playwright unit tests.

---

## 14. Build and release process

| Command                                 | Output                                                                                                                                                                                                                                                                |
| :-------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run build`                         | `dist/index.*` and `dist/playwright.*` (`.js`, `.cjs`, `.d.ts`, `.d.cts`), shared `chunk-*` and `types-*` files, source maps, `dist/dashboard/report.js` and `report.css`, and the CLI `dist/cli.js` (both built in tsup's `onSuccess` so `clean` cannot remove them) |
| `npm run dev`                           | The same, in watch mode                                                                                                                                                                                                                                               |
| `npm run typecheck`                     | `tsc --noEmit` for library and tests, then for the dashboard with its DOM tsconfig                                                                                                                                                                                    |
| `npm run lint` / `npm run format:check` | ESLint (strict type-checked) and Prettier                                                                                                                                                                                                                             |
| `npm run clean`                         | Removes `dist/`                                                                                                                                                                                                                                                       |
| `npm pack --dry-run`                    | Lists the tarball; `prepack` cleans and rebuilds first                                                                                                                                                                                                                |
| `npm run check:package`                 | Consumer checks (§13)                                                                                                                                                                                                                                                 |

**Versioning.** Semantic Versioning applies to the exports of both entry points, the `reportwright` command and report schema `1.x` from v1.0.0. The package version appears in two places: `package.json` and `REPORTWRIGHT_VERSION` in [`src/core/version.ts`](src/core/version.ts), which is stamped into every report. A unit test fails when they differ, so `npm version` must be followed by updating `version.ts`. The report schema version (`CURRENT_REPORT_SCHEMA_VERSION`) is versioned independently of the package.

**Changelog.** [CHANGELOG.md](CHANGELOG.md) follows Keep a Changelog and ships in the package.

**Release procedure.** [docs/releasing.md](docs/releasing.md) is the checklist: green CI, audit review, changelog, version bump, full local verification and pack review, `npm publish` with two-factor authentication (or provenance from Actions), tag, and GitHub release using the text in [docs/releases/](docs/releases/). Publishing is irreversible.

---

## 15. Design decisions and trade-offs

| Decision                                                       | Why                                                                                                                                                                                         | Trade-off                                                                                                                                                              |
| :------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Static discovery instead of executing source files**         | Safe on untrusted repositories, needs no project dependencies or Python, runs alongside the test run, deterministic.                                                                        | Cannot see tests produced at runtime (loops, computed titles, generated parametrize IDs, plugins). These are reported, not guessed, and still appear when executed.    |
| **Common framework-independent data model**                    | One generator and one dashboard for every framework; adapters stay small; the report format is stable.                                                                                      | Some framework concepts have no first-class field and go into `metadata`; the dashboard shows them generically (for example annotations) rather than specially.        |
| **Deterministic hash IDs instead of framework IDs**            | Framework IDs (Playwright's `test.id`, pytest node IDs) are not available to static discovery and may vary across runs; a hash of path, hierarchy, and title is computable from both sides. | Renaming a test or moving its file changes its ID. Discovery and execution must agree on the root directory.                                                           |
| **JUnit XML as the pytest execution interface**                | Built into pytest (no plugin to install), widely produced in CI, needs no Python-side code from ReportWright, and can be imported after the fact.                                           | Lossy: no steps, per-test start times, versions, or rerun failure details. A pytest plugin would give richer data but would require a Python package and distribution. |
| **Separate discovery and execution capabilities**              | Either can run alone; a framework can be added with only one of them; failures on one side never drop the other side's data.                                                                | Two contracts exist (`StaticDiscoveryAdapter` for per-file parsing, `TestFrameworkAdapter` for the registry), which a newcomer must learn to tell apart.               |
| **Local-first, offline HTML**                                  | Works from CI artifacts, ZIP files, and air-gapped machines; nothing to host or secure; strict CSP.                                                                                         | All data is embedded, so very large runs produce large HTML files (about 37 MB for 30,000 results); no server-side search or pagination.                               |
| **File-based attachments copied into the report**              | Portable folders; attachments outlive the test-results directory; previews work offline.                                                                                                    | Disk usage doubles for large traces and videos; `link` mode exists but makes the report non-portable.                                                                  |
| **No backend or database**                                     | No operational burden, no data leaves the machine.                                                                                                                                          | No history, trends, or cross-run flakiness.                                                                                                                            |
| **Hand-written XML reader, glob matcher, DOM builder, charts** | Small, auditable, no dependency surface for security-sensitive parsing and rendering; works over `file://`.                                                                                 | Narrower feature sets than general libraries (for example the glob subset), which must be extended deliberately.                                                       |
| **Reporter never fails the run**                               | A reporting tool must not turn a green test run red.                                                                                                                                        | Generation errors are only logged and exposed through `getReportError()`; CI does not fail on them by default.                                                         |

---

## 16. Current limitations

| Area                           | Limitation                                                                                                                                                                                                                        |
| :----------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dynamic discovery              | Tests declared in loops, helpers, conditionals, with computed titles, through path aliases or packages, or created by `exec()`/plugins are not discovered.                                                                        |
| Parametrized identity          | Discovery sees one `test_x`; executed instances `test_x[...]` replace it only when they ran. Coverage counts instances individually but unexecuted functions once. Playwright tests generated in loops are not discovered at all. |
| Discovery vs framework filters | Discovery does not apply Playwright `testMatch`/`testIgnore`/`grep`/projects or pytest `python_files`/`testpaths`; filtered tests appear as not executed (by design). Per-project inventory is not available.                     |
| JUnit XML                      | No steps, per-test start times, OS, versions, markers of executed tests, or failure details of earlier reruns; `xfail(strict=False)` passes look like normal passes; `--junitprefix` breaks file mapping.                         |
| One framework per report       | Playwright and pytest runs produce separate reports; no history.                                                                                                                                                                  |
| Browser coverage               | The dashboard is tested in Chromium only. Other modern browsers are expected to work but are not in CI. macOS is not tested.                                                                                                      |
| Large inputs                   | JUnit XML is read into memory whole with no size limit; reports embed all data.                                                                                                                                                   |
| Configuration                  | `attachments.mode: 'inline'` is not implemented (falls back to copy). `adapter`, `adapters`, and `adapterOptions` are accepted but unused. `report.includePassedTests` only changes the dashboard's default filter.               |
| Privacy                        | Reports include absolute test file paths and, in CI, branch and commit from environment variables.                                                                                                                                |
| Playwright metadata            | Browser version is not available from the reporter API; browser info only from `project.use`; step timeouts are recognised heuristically; tests that never started have no result.                                                |
| Failure grouping               | Matches error name plus first message line; a heuristic, labelled as such.                                                                                                                                                        |

---

## 17. Future roadmap (unimplemented)

**Nothing in this section exists in the code.** These are possible directions, listed to help contributors see where the architecture leaves room, not commitments.

| Idea                               | What the architecture already offers                                                                                 | What would be needed                                                                                                                                                              |
| :--------------------------------- | :------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Combined multi-framework reports   | `ReportDataset.executions` is an array; `framework` is per test case; discovery can already scan several frameworks. | A merge of datasets from several executions, validation of multi-execution reports, and dashboard filters per execution.                                                          |
| Jest / Vitest adapters             | `StaticDiscoveryAdapter` (Babel already parses JS/TS); `TestFrameworkAdapter`; `FrameworkId` is an open union.       | A discovery adapter recognising their APIs (note the Playwright adapter deliberately ignores `vitest`/`@jest/globals`), and an execution side (a custom reporter or JSON import). |
| More Python execution integrations | The pytest converter and identity rules.                                                                             | For example a pytest plugin emitting richer data (steps, versions, rerun failures).                                                                                               |
| Java / C# frameworks               | `TestLanguage` lists `java` and `csharp`; JUnit XML parsing exists.                                                  | Source parsers for those languages and framework-specific identity rules.                                                                                                         |
| Historical analytics               | Stable test IDs are already consistent across runs.                                                                  | Storage across runs, which conflicts with the no-backend principle and would need a design decision.                                                                              |
| Advanced failure intelligence      | `computeFailureGroups` and the error model.                                                                          | Better signatures (normalized messages, stack frames) with honest labelling.                                                                                                      |

---

## 18. Contribution and development guidelines

### Where things go

| Change                            | Location                                                                                                                                                                                                                                                      |
| :-------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A new field on a core entity      | `src/core/models/*`. Make it optional; extend `validate.ts` if it needs checks; bump the schema minor version in `src/core/schema/version.ts`; update [Core Data Model](docs/architecture/core-data-model.md). Prefer `metadata` for framework-specific data. |
| A new configuration option        | `src/core/config/types.ts`, `defaults.ts`, `resolve.ts` (validation and merge), tests in `tests/unit/config`, and the docs that describe it. Only add options that some code actually reads.                                                                  |
| A new dashboard view or component | `src/dashboard/pages` or `components`; build DOM only with `h()`; no Node imports.                                                                                                                                                                            |
| A new public export               | `src/index.ts` (or `src/playwright.ts` if it is Playwright-specific; the root must never import `adapters/playwright`), `tests/unit/public-api.test.ts`, and `docs/api.md` together.                                                                          |

### Adding a discovery adapter

Implement `StaticDiscoveryAdapter` ([`src/discovery/types.ts`](src/discovery/types.ts)). The engine handles scanning, exclusions, reading, IDs, suites, merging, and diagnostics bookkeeping; the adapter only turns one file into a declaration tree:

```ts
import type { StaticDiscoveryAdapter } from '../types.js';

export const exampleDiscoveryAdapter: StaticDiscoveryAdapter = {
  id: 'example',
  name: 'Example Framework',
  framework: 'example',
  languages: ['javascript'],
  languageOf: (relativeFilePath) =>
    relativeFilePath.endsWith('.example.js') ? 'javascript' : undefined,
  async discoverFile(input, context) {
    // Parse input.source with a lazily imported parser. Never evaluate it.
    // Use context.readFile() for imported helper modules and context.cache for per-run caching.
    return {
      status: 'parsed',
      suites: [],
      tests: [
        { title: 'literal title', location: { line: 1, column: 1 }, tags: [], modifiers: [] },
      ],
      diagnostics: [],
    };
  },
};
```

Rules:

- Report only titles that are literal in the source; emit a diagnostic for anything dynamic.
- Return `parse-error` with a `PARSE_ERROR` diagnostic instead of throwing.
- Load parsers with dynamic `import()` so the package entry point stays light, and add the parser as a runtime dependency only if it is pure JavaScript.
- Use the same `fullTitle` and hierarchy conventions as the framework's execution side, or IDs will not match.
- To make it built-in, add it to `BUILT_IN_DISCOVERY_ADAPTERS` in [`discover.ts`](src/discovery/discover.ts) and export it; check what the Playwright reporter and pytest importer pass as `discoveryAdapters`.

### Adding an execution adapter

1. Produce a `ReportDataset` (or an `ExecutionAdapterResult`) from the framework's output, in `src/adapters/<framework>/`.
2. Compute test case IDs with `createStableTestCaseId`, using the same root as discovery.
3. Map statuses with `normalizeStatus` plus framework-specific rules; keep the original string in `rawStatus`; use `unknown` when the outcome is not known.
4. Put evidence (errors, steps, attachments) on attempts. Keep in-memory attachment bodies in a side map for `generateReport({ attachmentBodies })`.
5. Turn every input problem into a `CollectionDiagnostic`; throw only for programmer errors.
6. Provide a high-level entry point in the style of `importPytestResults` (execute nothing, merge discovery, return the dataset and bodies), and optionally a `TestFrameworkAdapter` with a `register<Framework>Adapter(registry)` helper.

### Keeping common models clean

Framework names, framework status strings, and framework IDs never appear in `src/core`, `src/generator`, or `src/dashboard` logic. Framework data goes into `metadata`, `rawStatus`, `discovery.externalId`, or annotations. When the dashboard needs something new, add a neutral field (for example "annotations" rather than "pytest markers").

### Testing expectations

- Unit tests for every new mapper, parser rule, and branch; an integration test against the real framework when one exists (as for Playwright and pytest).
- A regression test for every fixed defect; for security fixes, a test that fails without the fix.
- Dashboard changes need a browser check over `file://` in `report-ui.integration.test.ts` when they affect behaviour.
- Performance-sensitive code (parsers, discovery, dashboard lists) should be measured on large inputs before and after.

### Coding conventions

- TypeScript strict mode with `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, and `verbatimModuleSyntax`; ESLint `strictTypeChecked` and `stylisticTypeChecked`; Prettier (single quotes, trailing commas, width 100, LF).
- ESM source with `.js` import specifiers; `import type` for types (enforced).
- Optional properties are omitted rather than set to `undefined` (spread `...(x !== undefined ? { x } : {})`), which keeps JSON output clean under `exactOptionalPropertyTypes`.
- Immutable data: inputs are never mutated; results are frozen where they leave a module.
- Deliberate shortcuts with a known ceiling are marked with a `ponytail:` comment naming the limit and the upgrade path.

### Public API changes

The exports of `reportwright` and `reportwright/playwright`, the `reportwright` command and report schema `1.x` follow Semantic Versioning. Adding an export or an optional field is a minor change. Removing or renaming an export, changing a signature incompatibly, changing stable ID computation, or changing report schema semantics is a major change and needs explicit justification. Update `public-api.test.ts`, `docs/api.md`, and `CHANGELOG.md` with any change.

### Security requirements

- Never execute, import, or evaluate user project files or test output.
- Never render data as HTML; use `h()` and text nodes, and route URLs through the existing filter.
- Resolve and check real paths before reading or writing; write new files with exclusive flags; keep everything inside the report or discovery root.
- Bound work on untrusted input (size, depth, count) and degrade to diagnostics.
- Do not weaken the CSP or add network access to the report.
