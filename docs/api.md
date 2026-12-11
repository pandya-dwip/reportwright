# API Reference

Everything below is exported from the package root (`import … from 'reportwright'` or `require('reportwright')`). Nothing else is public: deep imports such as `reportwright/dist/...` are not supported and may change in any release.

**Stability.** From v1.0.0 the package follows [Semantic Versioning](https://semver.org/). Removing or renaming an export, or changing a signature incompatibly, needs a major release. The exported list is pinned by `tests/unit/public-api.test.ts`.

All types (`ReportDataset`, `TestCase`, `TestResult`, `ReportWrightUserConfig`, `GenerateReportOptions`, …) are exported as TypeScript types. The data model is described in [Core Data Model](architecture/core-data-model.md).

## Playwright

| Export                                      | Kind     | Purpose                                                                                                   |
| :------------------------------------------ | :------- | :-------------------------------------------------------------------------------------------------------- |
| `default`, `ReportWrightPlaywrightReporter` | class    | The Playwright reporter. Used by name in `playwright.config.ts`: `reporter: [['reportwright', options]]`. |
| `createPlaywrightReporter(options?)`        | function | Creates a configured reporter instance (for wrappers and tests).                                          |
| `playwrightAdapter`                         | adapter  | The Playwright `TestFrameworkAdapter` (execution normalization and discovery).                            |
| `registerPlaywrightAdapter(registry)`       | function | Registers `playwrightAdapter` on an `AdapterRegistry`.                                                    |
| `playwrightDiscoveryAdapter`                | adapter  | Static discovery for Playwright JavaScript/TypeScript test files.                                         |

Options: [Playwright Integration Guide §3](integrations/playwright.md#3-reporter-configuration).

## pytest

| Export                            | Kind     | Purpose                                                                                                                     |
| :-------------------------------- | :------- | :-------------------------------------------------------------------------------------------------------------------------- |
| `importPytestResults(options)`    | async    | Reads pytest JUnit XML (`junitXmlPath` or `junitXml`), runs discovery, returns `{ dataset, attachmentBodies, discovery? }`. |
| `pytestAdapter`                   | adapter  | The pytest `TestFrameworkAdapter`.                                                                                          |
| `registerPytestAdapter(registry)` | function | Registers `pytestAdapter` on an `AdapterRegistry`.                                                                          |
| `pytestDiscoveryAdapter`          | adapter  | Static discovery for `test_*.py` / `*_test.py` files.                                                                       |

Details: [pytest Support](pytest.md).

## Report generation

| Export                                  | Kind     | Purpose                                                                                                                       |
| :-------------------------------------- | :------- | :---------------------------------------------------------------------------------------------------------------------------- |
| `generateReport(dataset, options?)`     | async    | Validates the dataset and writes the offline report. Returns `{ outputDir, indexHtmlPath, dataJsonPath, warnings, summary }`. |
| `validateReportDataset(dataset)`        | function | Checks a dataset without writing anything. Returns `{ valid, errors, warnings }`.                                             |
| `serializeReportDocument(document)`     | function | Serializes a `ReportDocument` to JSON (the format of `data/report.json`).                                                     |
| `parseReportDocument(json)`             | function | Parses and validates `data/report.json`; accepts any compatible (`1.x`) schema version.                                       |
| `toJsonCompatible(input, rootPath?)`    | function | Converts a value to JSON-safe data and reports every lossy conversion.                                                        |
| `escapeJsonForHtml(json)`               | function | Escapes JSON so it can be embedded in an HTML `<script>` element safely.                                                      |
| `computeReportSummary(dataset, assets)` | function | The report's aggregate metrics.                                                                                               |
| `computeFailureGroups(dataset)`         | function | Groups failing results by error name and first message line (a heuristic, not root-cause analysis).                           |
| `isFlakyResult(result)`                 | function | `true` when the final status is `passed` after at least one non-passing attempt.                                              |
| `isDiscoveredTestCase(testCase)`        | function | `true` for test cases found by static discovery.                                                                              |
| `REPORT_DOCUMENT_FORMAT`                | constant | `'reportwright-report'`, the `format` field of a report document.                                                             |
| `ReportValidationError`                 | class    | Thrown for invalid datasets or documents; `issues` lists the problems.                                                        |
| `ReportGenerationError`                 | class    | Thrown when the report cannot be written (unsafe output directory, missing assets).                                           |

Details: [Report Generation](report-generation.md).

## Discovery

| Export                                  | Kind     | Purpose                                                                |
| :-------------------------------------- | :------- | :--------------------------------------------------------------------- |
| `discoverTests(options?)`               | async    | Scans source files with the built-in (or given) discovery adapters.    |
| `mergeDiscoveryResult(dataset, result)` | function | Adds discovered tests to a dataset; executed tests keep their results. |

Details: [Test Discovery](test-discovery.md).

## Configuration

| Export                       | Kind     | Purpose                                                                                  |
| :--------------------------- | :------- | :--------------------------------------------------------------------------------------- |
| `resolveConfig(userConfig?)` | function | Validates user options and fills in defaults, returning a complete `ReportWrightConfig`. |
| `validateConfig(userConfig)` | function | Throws `ConfigValidationError` for invalid options.                                      |
| `DEFAULT_CONFIG`             | constant | The resolved default configuration.                                                      |
| `DEFAULT_EXCLUDES`           | constant | Default exclude globs; spread it when adding your own `exclude` patterns.                |
| `ConfigValidationError`      | class    | Lists each invalid option in `issues`.                                                   |

Details: [Core Infrastructure](architecture/core-infrastructure.md).

## Identity, normalization, schema

| Export                               | Kind     | Purpose                                                                                |
| :----------------------------------- | :------- | :------------------------------------------------------------------------------------- |
| `createStableTestCaseId(input)`      | function | Deterministic test case ID from framework, file, suite path and title.                 |
| `createCanonicalTestIdentity(input)` | function | The human-readable identity string the ID is hashed from.                              |
| `normalizeRelativePath(path)`        | function | Normalizes a project-relative path to POSIX form; rejects absolute and escaping paths. |
| `normalizeStatus(raw, overrides?)`   | function | Maps a framework status to a ReportWright `TestStatus`.                                |
| `normalizeTimestamp(input)`          | function | Converts dates and numbers to ISO 8601 UTC.                                            |
| `normalizeDurationMs(value, unit?)`  | function | Converts a duration to non-negative milliseconds.                                      |
| `calculateDurationMs(start, end)`    | function | Duration between two timestamps.                                                       |
| `CURRENT_REPORT_SCHEMA_VERSION`      | constant | `'1.1.0'`.                                                                             |
| `isCompatibleSchemaVersion(version)` | function | `true` for versions with the same major version.                                       |
| `createReportMetadata(input)`        | function | Creates `ReportMetadata` stamped with the current schema version.                      |

## Adapter registry

| Export                                                                 | Kind  | Purpose                                          |
| :--------------------------------------------------------------------- | :---- | :----------------------------------------------- |
| `AdapterRegistry`, `createAdapterRegistry()`                           | class | An explicit registry of `TestFrameworkAdapter`s. |
| `DuplicateAdapterError`, `AdapterNotFoundError`, `InvalidAdapterError` | class | Registry errors.                                 |

## Package identity

| Export                 | Kind     | Purpose                                               |
| :--------------------- | :------- | :---------------------------------------------------- |
| `PACKAGE_NAME`         | constant | `'reportwright'`.                                     |
| `getPackageIdentity()` | function | `{ name }`, the version-independent package identity. |
