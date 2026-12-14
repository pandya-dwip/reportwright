# ReportWright Core Data Model Architecture

This document describes the framework-independent TypeScript domain model located under [src/core/models/](../../src/core/models/index.ts).

## 1. Design Goals

- **Framework independence:** Core entities contain no Playwright, pytest, JUnit, NUnit, PHPUnit, or RSpec imports or framework-specific types.
- **Separation of concerns:** Test definitions, test runs, run outcomes, and retry attempts are modeled independently.
- **Retry preservation:** Earlier failed/timed-out attempts remain inspectable alongside passing retries.
- **Distinguish unavailable vs. empty:** Optional fields (`undefined`) indicate data that a framework or source cannot provide, whereas empty arrays (`[]`) or `0` indicate known empty collections or zero counts.
- **Static & offline friendliness:** All timestamps use ISO 8601 strings and attachments reference files on disk rather than embedding large binary payloads.

## 2. Entity Relationship Diagram

```mermaid
erDiagram
    ReportMetadata ||--|{ TestExecution : "references executionIds"
    TestSuite ||--o{ TestSuite : "parentSuiteId / childSuiteIds"
    TestSuite ||--o{ TestCase : "testCaseIds / suiteId"
    TestExecution ||--o{ TestResult : "resultIds / executionId"
    TestCase ||--o{ TestResult : "testCaseId"
    TestResult ||--|{ TestAttempt : "attempts"
    TestAttempt ||--o{ TestStep : "steps"
    TestStep ||--o{ TestStep : "parentStepId / steps"
    TestAttempt ||--o{ Attachment : "attachments"
```

## 3. Domain Entities

### `TestCase` ([test-case.ts](../../src/core/models/test-case.ts))

Represents a test definition independent of any single run.

- Holds identity (`id`, optional `stableId`), titles (`title`, `fullTitle`), optional paths (`filePath`, `relativeFilePath`), `language`, `framework`, `suiteHierarchy`, optional `suiteId`, `tags`, optional `sourceLocation`, and optional `discovery`.
- Does **not** hold a permanent execution status, because a test case can be executed across multiple runs, browsers, and projects—or discovered without ever running.
- Making `filePath`, `relativeFilePath`, `sourceLocation`, and `discovery` optional supports both discovered-only tests and historical executed tests whose source files have since been deleted.

### `TestSuite` ([test-suite.ts](../../src/core/models/test-suite.ts))

Represents a logical grouping of test cases and nested child suites.

- Supports arbitrary nesting via `parentSuiteId` (omitted for root suites) and `childSuiteIds`.
- Links directly contained tests via `testCaseIds`.
- `filePath` and `relativeFilePath` are optional so virtual, project-level, or package-based suites (such as Java packages or C# namespaces) can be represented cleanly.

### `TestExecution` ([test-execution.ts](../../src/core/models/test-execution.ts))

Represents a single test execution run.

- Captures run identity (`id`), `projectName`, optional `projects`, `reportTitle`, `startedAt`, optional `finishedAt`/`durationMs`, `operatingSystem`, `runtime`, optional `environment`, optional `browser`/`browsers`, `framework` (`FrameworkInfo`), and `metadata` (`ExecutionMetadata`).
- References produced results via `resultIds` rather than embedding full `TestResult` payloads directly, avoiding data duplication.

### `TestResult` ([test-result.ts](../../src/core/models/test-result.ts))

Represents the outcome of executing one `TestCase` within one `TestExecution` (optionally scoped to a specific `projectName` and `browser`).

- Links `testCaseId` and `executionId`.
- Tracks aggregate outcome information: final `status` (`TestStatus`), optional `rawStatus`, total `durationMs`, overall `startedAt`, optional `finishedAt`, `retryCount`, and the ordered `attempts` array.
- Does not store mutable copies of `errors`, `steps`, or `attachments`; `TestAttempt` is the canonical owner of individual execution details.

### `TestAttempt` ([test-attempt.ts](../../src/core/models/test-attempt.ts))

Represents one individual execution attempt of a test case (1-based `attemptNumber`: `1` for initial run, `2` for first retry, etc.).

- Canonical owner of per-attempt `status`, optional `rawStatus`, `durationMs`, timestamps, `errors`, `steps`, `attachments`, and optional `workerIndex`.

### `TestStep` ([test-step.ts](../../src/core/models/test-step.ts))

Represents an action, assertion, hook, fixture, or logical step within a `TestAttempt`.

- Supports nested trees via both `parentStepId` and recursive `steps`.
- `startedAt` and `finishedAt` are optional because some test frameworks only emit step durations.

### `Attachment` ([attachment.ts](../../src/core/models/attachment.ts))

Represents evidence produced during execution without embedding large binary files.

- Supports `screenshot`, `video`, `trace`, `log`, `text`, `json`, `api-request`, `api-response`, `custom`, and extensible string types.
- Uses `filePath` and/or `relativePath` references alongside `contentType`, optional `description`, optional `sizeBytes`, and optional `metadata`.

### `ReportMetadata` ([report-metadata.ts](../../src/core/models/report-metadata.ts))

Represents top-level metadata for a generated static report artifact (`reportId`, `reportTitle`, `projectName`, `packageVersion`, `generatedAt`, `executionIds`, `schemaVersion`, and optional `metadata`).

## 4. Why `TestCase`, `TestExecution`, `TestResult`, and `TestAttempt` Are Separate

1. **Discovered vs. executed tests:** A `TestCase` can exist in an inventory before or without any `TestResult` (discovered-only tests).
2. **Historical trends & multi-project runs:** One `TestCase` can accumulate many `TestResult` records across multiple `TestExecution` runs (e.g., CI builds over time) and across multiple projects/browsers within the same `TestExecution` (e.g., `chromium` and `firefox`).
3. **Flakiness & retry analysis:** Separating `TestResult` (aggregate outcome for a test in a run) from `TestAttempt` (each execution try) prevents retries from overwriting failure stacks, screenshots, or traces from earlier failed attempts.
4. **Orphaned historical results:** Separating `TestCase` and `TestResult` ensures old `TestResult` records remain inspectable even if the test source file is later moved or deleted.

## 5. Multi-Framework Support Strategy

- **Open union literals:** `FrameworkId` (`'playwright' | 'pytest' | 'junit' | 'nunit' | 'xunit' | 'phpunit' | 'rspec' | (string & {})`) and `TestLanguage` provide strict autocomplete for known frameworks without rejecting other or custom adapters.
- **Normalized status + raw preservation:** `TestStatus` covers `passed`, `failed`, `skipped`, `timedOut`, `interrupted`, `expectedFailure`, and `unknown`, while `rawStatus` preserves framework-specific values (such as pytest `xfail` or RSpec `pending`).
- **Extensible metadata:** `ExtensibleMetadata` (`Readonly<Record<string, unknown>>`) provides a typed extension point across entities without resorting to `any`.
- **Optional environment & browser fields:** `browser` and `browsers` are optional on `TestExecution` and `TestResult` so non-browser frameworks (API, unit, JVM, Python) map naturally.

## 6. Design Decisions & Current Limitations

- **Runtime validation:** the model types are compile-time contracts. At runtime, `validateReportDataset` checks a dataset (references, statuses, attempts, duplicates) before a report is generated, and `parseReportDocument` validates `data/report.json`; see [Report Generation](../report-generation.md).
- **1-based `attemptNumber`:** `attemptNumber` starts at `1` (initial execution) while `retryCount` starts at `0` (zero retries), matching human-facing attempt numbering; the Playwright adapter maps Playwright's 0-based `retry` index to `retry + 1`.
- **Reference-based linkage:** `TestExecution.resultIds` and `TestResult.testCaseId` / `executionId` store IDs rather than embedding duplicated full objects. `data/report.json` stores the normalized collections side by side, and the dashboard resolves the references when it loads them.
