# ReportWright Core Infrastructure Architecture

This document describes the M2 core infrastructure modules that power configuration resolution, stable test identity, adapter orchestration, normalization, and report schema versioning—while remaining completely framework-agnostic.

## 1. Configuration Architecture ([src/core/config/](../../src/core/config/index.ts))

The configuration system centers on `ReportWrightUserConfig` (partial user input), `DEFAULT_CONFIG`, `validateConfig`, and `resolveConfig`.

### Sections

| Section       | Purpose                               | Key Options                                                                                                                                                                      |
| :------------ | :------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| General       | Top-level report identity and theming | `title`, `projectName`, `outputDir`, `theme` (`'light' \| 'dark' \| 'system'`)                                                                                                   |
| `report`      | Report generation behavior            | `cleanOutputDir`, `includePassedTests`                                                                                                                                           |
| `attachments` | Evidence collection & output paths    | `enabled`, `mode` (`'copy' \| 'inline' \| 'link'`), `outputDir`, `includeScreenshots`, `includeVideos`, `includeTraces`, `maxFileSizeBytes`                                      |
| `discovery`   | Static test inventory settings        | `enabled`, `scope` (`'workspace' \| 'paths'`), `testMatch`, `exclude`, `rootDir`, `languages`, `frameworks` (see [Test Discovery](../test-discovery.md#7-configuration-options)) |
| Frameworks    | Adapter selection & extensibility     | `adapter`, `adapters`, `adapterOptions`                                                                                                                                          |
| `exclude`     | Global path exclusion globs           | `exclude`                                                                                                                                                                        |

### Resolution, Merging & Validation Rules

1. **Pure & immutable:** `resolveConfig(userConfig?)` never performs filesystem I/O and never mutates caller-supplied objects or arrays. Returned objects and arrays are frozen (`Object.freeze`).
2. **Nested object merging:** `report`, `attachments`, and `discovery` merge field-by-field onto their corresponding default objects.
3. **Explicit array replacement:** When a user provides an array (`exclude`, `adapters`, `discovery.testMatch`, `discovery.exclude`, `discovery.languages`, `discovery.frameworks`), it **replaces** the default array instead of concatenating. Omitting an array property inherits the default.
4. **Default excludes:** `DEFAULT_EXCLUDES` skips `node_modules`, `.git`, `dist`, `build`, `coverage`, `.next`, `.nuxt`, `.output`, `vendor`, `test-results`, `playwright-report`, `blob-report`, and the Python environments and caches `.venv`, `venv`, `site-packages`, `__pycache__`, `.tox`, `.nox` and `.pytest_cache` (each as `**/<name>/**`). Patterns are matched against paths relative to the discovery root, so an explicitly configured root is scanned even if its own path contains one of these names. `discovery.exclude` is added to the global `exclude` list for discovery only.
5. **Discovery scope:** `'workspace'` (default) inspects every file under the discovery root that an adapter supports; `'paths'` inspects only files matching `discovery.testMatch`. `discovery.languages` and `discovery.frameworks` restrict which discovery adapters run.
6. **Strict validation:** `validateConfig` rejects invalid types, empty strings, invalid enum values, negative/non-finite sizes, and empty `discovery.testMatch` when discovery is enabled, throwing `ConfigValidationError` with dot-delimited field paths (for example, `"attachments.mode"` or `"exclude[1]"`).

## 2. Stable Test Case Identity ([src/core/identity/](../../src/core/identity/index.ts))

`createStableTestCaseId(input)` computes a deterministic identifier (`tc_<24-hex>`, derived from SHA-256 of `createCanonicalTestIdentity(input)`) so the same logical test keeps the same ID across executions, browsers, operating systems, and report generations.

### Canonical Identity Inputs

1. `framework` (e.g., `"playwright"`, `"pytest"`)
2. `relativeFilePath` normalized via `normalizeRelativePath(...)`
3. `suiteHierarchy` (ordered suite names)
4. `fullTitle`
5. Optional `sourceLocation` (`line`, optional `column`) strictly as a disambiguator when duplicate tests share the same file, suite hierarchy, and title.

### Guarantees & Exclusions

- **Cross-platform path normalization:** `normalizeRelativePath` converts Windows `\` to `/`, resolves `.` and internal `..`, collapses repeated slashes, and rejects empty, root-escaping, or absolute machine paths (`C:\...`, `\\server\...`, `/...`).
- **Execution-independent:** Browser names, project names, execution IDs, and report IDs are intentionally excluded.

## 3. `TestResult` vs. `TestAttempt` Ownership

ReportWright enforces strict ownership between aggregate outcomes and attempt-level execution evidence:

- **`TestAttempt` (Canonical Attempt Owner):** Owns individual `status`, optional `rawStatus`, `durationMs`, `startedAt`/`finishedAt`, `errors`, `steps`, `attachments`, and `workerIndex`. Retries append new `TestAttempt` records rather than overwriting earlier diagnostics.
- **`TestResult` (Aggregate Outcome):** Owns `testCaseId`, `executionId`, optional per-result `projectName`/`browser`, overall `status`, optional `rawStatus`, `retryCount`, aggregate `durationMs`, overall `startedAt`/`finishedAt`, and the ordered `attempts` array.

`TestResult` intentionally does **not** store independent mutable copies of `errors`, `steps`, or `attachments`.

## 4. Framework Adapter Contracts ([src/core/adapters/](../../src/core/adapters/index.ts))

`TestFrameworkAdapter` defines the contract between ReportWright's core and framework-specific implementations:

- **Identity & metadata:** `id`, `name`, `languages`, optional `version`.
- **Independent capabilities (`AdapterCapabilities`):**
  - `supportsDiscovery` + optional `discovery` (`TestDiscoveryCapability`)
  - `supportsExecution` + optional `execution` (`TestExecutionCapability`)

Separating discovery from execution allows an adapter to support static test inventory only, execution-result ingestion only, or both—without coupling core contracts to any specific framework API.

`playwrightAdapter` supports both. Its discovery capability is backed by the static discovery engine in [src/discovery/](../../src/discovery/index.ts): a language-neutral scanner and engine (file walking, exclusions, identity, diagnostics) plus `StaticDiscoveryAdapter` implementations that parse one file each and return plain test and suite definitions. The engine assigns IDs with the same `createStableTestCaseId` used for execution. The built-in discovery adapters are `playwrightDiscoveryAdapter` (Playwright Test, JavaScript/TypeScript, parsed with `@babel/parser`) and `pytestDiscoveryAdapter` (pytest, Python, parsed with `@lezer/python`). See [Test Discovery](../test-discovery.md).

`pytestAdapter` ([src/adapters/pytest/](../../src/adapters/pytest/index.ts)) also supports both capabilities. Discovery uses `pytestDiscoveryAdapter`; execution converts pytest's JUnit XML report (`rawData: { junitXml, rootDir }`) into the same `TestExecution`, `TestCase`, `TestSuite` and `TestResult` models, with stable IDs from `createStableTestCaseId`. `importPytestResults()` combines both and returns a `ReportDataset` for `generateReport()`. Framework-specific parsing stays inside the adapter; no pytest-specific field was added to the core models. See [pytest Support](../pytest.md).

| Adapter             | Discovery                     | Execution                                                              |
| :------------------ | :---------------------------- | :--------------------------------------------------------------------- |
| `playwrightAdapter` | Static, JavaScript/TypeScript | Live reporter events (`normalizeExecution` from a Playwright snapshot) |
| `pytestAdapter`     | Static, Python                | JUnit XML import (`normalizeExecution` from XML text)                  |

## 5. Adapter Registry ([src/adapters/registry/](../../src/adapters/registry/index.ts))

`AdapterRegistry` (instantiated via `createAdapterRegistry()`) manages adapter registration explicitly:

- **No hidden magic:** Does not auto-load npm packages or instantiate adapters implicitly.
- **Invariant checks:** `register(adapter)` validates non-empty `id`, `name`, `languages`, and consistency between `capabilities` booleans and provided capability handlers (`InvalidAdapterError`).
- **Duplicate protection:** Rejects duplicate `adapter.id` registrations (`DuplicateAdapterError`).
- **Lookups:** Provides `get(id)`, `getOrThrow(id)` (`AdapterNotFoundError`), `has(id)`, `list()`, `listIds()`, and `listByCapability('discovery' | 'execution')`.

## 6. Framework-Neutral Normalization ([src/core/normalization/](../../src/core/normalization/index.ts))

Pure utility functions assist adapters in translating native framework outputs into core model types:

- **`normalizeStatus(rawStatus, overrides?)`:** Maps common status strings into `TestStatus` (`passed`, `failed`, `skipped`, `timedOut`, `interrupted`, `expectedFailure`, `unknown`) while preserving the original `rawStatus`. Optional `overrides` let each adapter override framework-specific semantics rather than assuming identical strings mean the same thing across frameworks.
- **`normalizeDurationMs(value, unit?)` & `calculateDurationMs(startedAt, finishedAt)`:** Require explicit units (`'ms' | 's' | 'us' | 'ns'`, defaulting to `'ms'`) and reject negative, `NaN`, or non-finite values with `RangeError`.
- **`normalizeTimestamp(input)`:** Converts valid ISO/date strings, `Date` instances, or finite Unix epoch millisecond numbers into UTC ISO 8601 strings (`IsoTimestamp`), throwing explicit errors on invalid inputs.

## 7. Schema Versioning ([src/core/schema/](../../src/core/schema/index.ts))

`CURRENT_REPORT_SCHEMA_VERSION` (`'1.1.0'`; 1.1.0 added the optional discovery run to `ReportDataset`) is the single authoritative SemVer constant for serialized ReportWright report schemas:

- **`MAJOR`:** Breaking structural or semantic changes to normalized report models.
- **`MINOR`:** Backwards-compatible additive fields or optional model capabilities.
- **`PATCH`:** Non-structural fixes or clarifications.

`createReportMetadata(input)` constructs `ReportMetadata` records automatically stamped with `CURRENT_REPORT_SCHEMA_VERSION` so schema version strings are never scattered across modules.
