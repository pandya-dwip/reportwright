# Independent Test Discovery

ReportWright can list the tests that exist in your source code, not only the tests that ran. It reads test files statically, builds an inventory of test cases and suites, and merges that inventory with the execution results, so the report shows which tests ran, which did not, and how much of the suite a run covered.

> **Supported today:** static discovery of **Playwright Test** in **JavaScript and TypeScript** files, and of **pytest** in **Python** files (see [pytest Support](pytest.md)). No other framework is discovered yet. Java, Kotlin, C#, PHP, Ruby and Go files are counted as unsupported and reported in a single informational diagnostic.

![Test Cases page with discovered, executed, and not-executed tests](images/report-test-discovery.png)

## 1. What independent test discovery means

Discovery answers "which tests are declared in this project?" without running anything. ReportWright scans the discovery root, parses each candidate file into a syntax tree ([`@babel/parser`](https://babeljs.io/docs/babel-parser) for JavaScript/TypeScript, [`@lezer/python`](https://github.com/lezer-parser/python) for Python), and walks the tree for declarations such as Playwright's `test(...)` and `test.describe(...)` or pytest's `def test_*` and `class Test*`.

It is independent in two ways:

- It never imports, requires, evaluates or runs project files, test files or configuration files. Only file contents are read.
- It does not depend on a test runner. `discoverTests()` works without Playwright or Python installed, and the Playwright reporter starts it in parallel with the run.

## 2. Difference between discovery and execution

|                         | Discovery                                                  | Execution                                          |
| :---------------------- | :--------------------------------------------------------- | :------------------------------------------------- |
| Source                  | Source files, parsed statically                            | Playwright reporter events                         |
| Answers                 | Which tests are declared                                   | Which tests ran and what happened                  |
| Produces                | `TestCase` and `TestSuite` records                         | `TestCase`, `TestSuite`, `TestResult` and attempts |
| Sees dynamic tests      | No (see §6)                                                | Yes                                                |
| Sees filtered-out tests | Yes (`grep`, `testIgnore`, `testMatch`, projects, `.only`) | No                                                 |

A `TestCase` has no permanent status. "Executed" means that the report holds at least one `TestResult` for it; "discovered" means that static discovery found it. Each test case's `discovery.discoverySource` records where it came from:

| `discoverySource` | Meaning                                                                      |
| :---------------- | :--------------------------------------------------------------------------- |
| `'static'`        | Found in source and not executed in this report.                             |
| `'hybrid'`        | Found in source and executed.                                                |
| `'execution'`     | Executed, but not found statically (for example, a test declared in a loop). |

A discovered test that did not run is **not** counted as passed, failed or skipped. It only appears in the discovery coverage figures and in the "Not executed" filters.

## 3. Supported language and framework combinations

| Framework       | Languages                       | Files                                                                   | Status                                     |
| :-------------- | :------------------------------ | :---------------------------------------------------------------------- | :----------------------------------------- |
| Playwright Test | TypeScript, JavaScript          | `.ts .tsx .mts .cts .js .jsx .mjs .cjs` (not `.d.ts`)                   | Supported                                  |
| pytest          | Python                          | `test_*.py`, `*_test.py` (other `.py` files are claimed but not parsed) | Supported; see [pytest Support](pytest.md) |
| Anything else   | Java, Kotlin, C#, PHP, Ruby, Go | `.java .kt .cs .php .rb .go`                                            | Not supported; counted as unsupported      |

**Which adapters run.** `discoverTests()` runs both adapters. The Playwright reporter runs only the Playwright adapter, because a Playwright run cannot execute pytest tests, and `importPytestResults()` runs only the pytest adapter. Set `discovery.frameworks` (for example `['playwright', 'pytest']`) to choose the adapters explicitly in all three.

The adapter contract (§13) is language-neutral, so further adapters can be added later without changing the engine.

## 4. Supported Playwright declaration patterns

**Tests**: `test(title, fn)` and `test(title, details, fn)`, plus `test.only`, `test.skip`, `test.fixme`, `test.fail` and `test.fail.only`. The `skip`, `fixme` and `fail` forms declare a test only when called with a title and a function, which is Playwright's own rule; `test.skip()` and `test.skip(condition, reason)` inside a test are modifiers and are ignored. The modifiers used are stored in `discovery.metadata.modifiers` (for example `['fixme']`) and shown in the report.

**Suites**: `test.describe(title, fn)` and its variants `.only`, `.skip`, `.fixme`, `.serial`, `.parallel`, `.serial.only` and `.parallel.only`. `test.describe(fn)` (no title) is an anonymous suite and adds no title level, as in Playwright. Nested suites are kept as a hierarchy.

**Where `test` may come from**:

- `import { test } from '@playwright/test'`, aliases (`import { test as it }`), the default import, namespace imports (`import * as pw` → `pw.test`) and `@playwright/experimental-ct-*` packages.
- CommonJS: `const { test } = require('@playwright/test')` and `const pw = require('@playwright/test')`.
- Fixtures: `const test = base.extend({...})`, chained `.extend()` calls and `mergeTests(a, b)`.
- Relative fixture modules: `import { test } from './fixtures'` is followed into the local file (with `.ts`/`.js`/`index.*` resolution and the TypeScript ESM `.js` → `.ts` convention), including re-exports, up to 8 modules deep. Those files are read, never executed.

**Tags**: tags follow Playwright's rules: `@tokens` in the describe titles and the test title, plus the `tag` details option (`{ tag: '@smoke' }` or `{ tag: ['@a', '@b'] }`) of tests and suites.

Calls on other objects named `test` (for example Vitest's, Jest's, `node:test` or Mocha's) are ignored, so a project that mixes unit and end-to-end tests does not produce false positives.

## 5. Static parsing behavior

- Each file is parsed as TypeScript (with JSX for `.tsx`) or JavaScript with JSX, ESM or CommonJS (`sourceType: 'unambiguous'`). A file with a syntax error produces a `PARSE_ERROR` diagnostic with the error's location and contributes no tests; the other files are unaffected.
- A cheap text check runs before parsing: a file that mentions neither `test` nor `@playwright/` is skipped without being parsed.
- Titles must be static: string literals, template literals without `${}`, string concatenations of those, and TypeScript wrappers such as `'x' as const`.
- Bodies of tests, hooks and fixtures are not inspected: tests cannot be declared there.
- Local variables that shadow `test` (a parameter called `test`, for example) are respected.
- Source locations use Playwright's convention: 1-based line and column of the called member (`describe` in `test.describe(...)`, `test` in `test(...)`), so they match the locations Playwright reports.

## 6. Dynamic test limitations

A static parser cannot know what a loop, a function call or a runtime value produces. ReportWright never guesses a title. Instead, it reports a diagnostic and leaves the test out:

| Pattern                                                 | Result                                                     |
| :------------------------------------------------------ | :--------------------------------------------------------- |
| `for (const x of items) test(\`case ${x}\`, ...)`       | `DYNAMIC_DECLARATION`; not discovered                      |
| `test(makeTitle(), ...)` or ``test(`case ${id}`, ...)`` | `DYNAMIC_TEST_TITLE`; not discovered                       |
| `test.describe(name, ...)` with a variable title        | `DYNAMIC_SUITE_TITLE`; the suite and its tests are skipped |
| Declarations inside a helper function called elsewhere  | `DYNAMIC_DECLARATION`; not discovered                      |
| `test` imported through a path alias or package         | `UNRESOLVED_TEST_IMPORT`; not discovered                   |

When such tests run, they still appear in the report from execution data, marked **Not discovered** with `discoverySource: 'execution'`.

## 7. Configuration options

Discovery uses the `discovery` block of the ReportWright configuration, plus the global `exclude` list. Discovery is **on by default**.

| Option                 | Default                                                                                                      | Description                                                                                                  |
| :--------------------- | :----------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------- |
| `discovery.enabled`    | `true`                                                                                                       | Turns discovery off when `false`. The report is then the same as without discovery.                          |
| `discovery.scope`      | `'workspace'`                                                                                                | `'workspace'`: every supported file under the root is inspected. `'paths'`: only files matching `testMatch`. |
| `discovery.testMatch`  | `['**/*.spec.{ts,js,mts,mjs,cts,cjs}', '**/*.test.{ts,js,mts,mjs,cts,cjs}', '**/test_*.py', '**/*_test.py']` | Globs, relative to the root, used by `scope: 'paths'`.                                                       |
| `discovery.exclude`    | `[]`                                                                                                         | Extra globs excluded from discovery only.                                                                    |
| `discovery.rootDir`    | Playwright's `testDir` (reporter) or the working directory (API)                                             | Directory to scan. See §8.                                                                                   |
| `discovery.languages`  | all                                                                                                          | Restricts discovery to adapters supporting these languages (`'typescript'`, `'javascript'`).                 |
| `discovery.frameworks` | all                                                                                                          | Restricts discovery to adapters for these frameworks (`'playwright'`).                                       |
| `exclude`              | see §9                                                                                                       | Global excludes, shared with reporting.                                                                      |

`'workspace'` is the default because Playwright's own `testMatch` can be anything; scanning every supported file finds tests in files with unusual names, and the pre-check in §5 keeps it cheap. Use `'paths'` with a precise `testMatch` to limit discovery to a known set of files.

```ts
// playwright.config.ts
reporter: [
  [
    'reportwright/playwright',
    {
      discovery: {
        scope: 'paths',
        testMatch: ['e2e/**/*.spec.ts'],
        exclude: ['e2e/experimental/**'],
      },
    },
  ],
],
```

## 8. Root directory and path resolution

- **In the Playwright reporter**, the root is the same directory that execution uses for relative paths: `discovery.rootDir` when set, otherwise Playwright's `testDir`. A relative `discovery.rootDir` is resolved against the directory containing `playwright.config`, like `outputDir`, never against the shell's working directory.
- **With `discoverTests()`**, the root is `discovery.rootDir` resolved against `baseDir`, which defaults to `process.cwd()`.
- All `relativeFilePath` values and globs are relative to the root and use `/` separators on every platform.
- A root configured explicitly is always scanned, even if its own path contains an excluded name such as `build/`: exclude globs are matched against paths **relative to the root**.
- A missing, unreadable or non-directory root produces a single error diagnostic (`ROOT_NOT_FOUND`, `ROOT_NOT_READABLE`, `ROOT_NOT_A_DIRECTORY`) and an empty inventory; the run and the report continue.
- The report's Settings page shows the root relative to the config directory (or `.`), not as an absolute path.

## 9. Exclusion behavior

Files and directories are excluded when they match the global `exclude` list or `discovery.exclude`. The defaults skip:

`node_modules`, `.git`, `dist`, `build`, `coverage`, `.next`, `.nuxt`, `.output`, `vendor`, `test-results`, `playwright-report`, `blob-report`, and the Python environments and caches `.venv`, `venv`, `site-packages`, `__pycache__`, `.tox`, `.nox` and `.pytest_cache` (each as `**/<name>/**`).

In addition:

- ReportWright's own `outputDir` is always skipped, as is any directory carrying the `.reportwright` marker of a generated report.
- Excluded directories are never entered, which is what keeps large `node_modules` trees cheap.
- Symbolic links and junctions are never followed. A link to a directory inside the root is already scanned through its real path; a link pointing outside the root is reported with `SYMLINK_OUTSIDE_ROOT` (info). This also rules out link cycles and duplicate files.
- Files larger than 2 MiB (`FILE_TOO_LARGE`), binary files (`BINARY_FILE`) and unreadable files (`FILE_READ_ERROR`) are skipped with a diagnostic.

Setting `exclude` replaces the default list, as described in [Core Infrastructure](architecture/core-infrastructure.md). Copy the defaults (`DEFAULT_EXCLUDES`) when you only want to add patterns, or use `discovery.exclude`, which is added to the global list.

## 10. Stable identity rules

Discovered tests receive exactly the IDs that execution produces, through the same `createStableTestCaseId()` function:

- Inputs: framework (`playwright`), the normalized `relativeFilePath`, and the suite title path plus the test title.
- The relative path is computed from the same root (§8), so both sides agree.
- Line and column numbers are **not** part of the ID: editing code above a test does not change its identity.
- Two tests with the same title path in one file are disambiguated with their source location, the same rule the execution collector uses, and reported with `DUPLICATE_TEST_DEFINITION`.
- Discovered suites receive IDs derived from the framework, file and suite title path.

## 11. How discovery data merges with execution data

The reporter merges discovery into the execution dataset before the report is generated (`mergeDiscoveryResult(dataset, discovery)`):

1. Test cases are matched by ID. A matched test keeps every execution field (results, attempts, steps, errors, attachments, and Playwright's location); discovery only fills in missing fields, and `discoverySource` becomes `'hybrid'`.
2. Discovered tests without a match are added with `discoverySource: 'static'` and no results. The suites leading to them are added as well.
3. Executed tests that discovery did not find keep `discoverySource: 'execution'` (or no discovery data).
4. If an ID matches but the full title or file differs, an `IDENTITY_CONFLICT` warning is recorded. If discovery found tests but none matched any executed test, `NO_IDENTITY_MATCHES` is recorded; this usually means that discovery and execution use different roots.
5. The merge is deterministic and never mutates its inputs. The scan summary, adapters and diagnostics are stored in `dataset.discovery`, which raised the report schema to **1.1.0** (a minor, backward-compatible addition).

If discovery fails, the report is still written from the execution data alone, a `DISCOVERY_FAILED` entry is added to `dataset.diagnostics`, and a warning is printed. Discovery never changes the Playwright run's exit code. Discovery runs once per run, in parallel with the tests.

**In the report:**

- **Overview**: the _Discovery coverage_ card shows executed discovered tests ÷ discovered tests × 100, and links to the tests that were not executed. It shows "—" when discovery did not run or found nothing.
- **Test Cases**: a _Discovery_ filter (discovered in source, executed, not executed, executed but not discovered), _Discovered_ and _Not executed_ labels, and language and framework filters when more than one value exists.
- **Test detail**: for a test that did not run, the page explains why there is no result instead of showing an empty one.
- **Settings**: a _Test discovery_ section with the root, scope, adapters, duration, file counts and diagnostics.

## 12. Discovery diagnostics

Each diagnostic has a `code`, `severity` (`error`, `warning` or `info`), `message`, and, where relevant, `relativeFilePath`, `location` and `adapterId`. At most 50 diagnostics per code are stored; the rest are counted in `omittedDiagnostics`, so a project with thousands of dynamic tests produces a small report.

| Code                        | Severity | Meaning                                                                           |
| :-------------------------- | :------- | :-------------------------------------------------------------------------------- |
| `ROOT_NOT_FOUND`            | error    | The discovery root does not exist.                                                |
| `ROOT_NOT_READABLE`         | error    | The discovery root cannot be read.                                                |
| `ROOT_NOT_A_DIRECTORY`      | error    | The discovery root is a file.                                                     |
| `DIRECTORY_READ_ERROR`      | warning  | A directory below the root could not be listed; it was skipped.                   |
| `SYMLINK_OUTSIDE_ROOT`      | info     | A link pointing outside the root was not followed.                                |
| `FILE_TOO_LARGE`            | warning  | A file over 2 MiB was skipped.                                                    |
| `BINARY_FILE`               | info     | A binary file with a source extension was skipped.                                |
| `FILE_READ_ERROR`           | warning  | A file could not be read.                                                         |
| `UNSUPPORTED_LANGUAGE`      | info     | Files in languages without a discovery adapter were found (one aggregated entry). |
| `PARSE_ERROR`               | warning  | A file could not be parsed; no tests were taken from it.                          |
| `ANALYSIS_FAILED`           | warning  | The parsed file could not be analysed.                                            |
| `ADAPTER_ERROR`             | warning  | An adapter threw while processing a file.                                         |
| `DYNAMIC_DECLARATION`       | warning  | A test or suite is declared in a loop or helper function (§6).                    |
| `DYNAMIC_TEST_TITLE`        | warning  | A test title is computed at runtime.                                              |
| `DYNAMIC_SUITE_TITLE`       | warning  | A suite title is computed at runtime.                                             |
| `INVALID_TEST_TITLE`        | warning  | A declaration has no title argument.                                              |
| `UNSUPPORTED_DECLARATION`   | warning  | A declaration form that discovery does not understand.                            |
| `UNRESOLVED_TEST_IMPORT`    | warning  | `test` comes from a module that cannot be traced to Playwright statically.        |
| `DUPLICATE_TEST_DEFINITION` | warning  | Two tests share a title path in one file.                                         |
| `IDENTITY_CONFLICT`         | warning  | (Merge) The same ID has a different title or file in discovery and execution.     |
| `NO_IDENTITY_MATCHES`       | warning  | (Merge) No discovered test matched an executed test.                              |

## 13. Programmatic API

```ts
import { discoverTests, mergeDiscoveryResult, playwrightDiscoveryAdapter } from 'reportwright';

const result = await discoverTests({
  baseDir: '/path/to/project', // default: process.cwd()
  discovery: { rootDir: 'tests', scope: 'workspace' },
});

console.log(result.summary.testsDiscovered, result.testCases.length, result.diagnostics);
```

- `discoverTests(options)` takes any `ReportWrightUserConfig` plus `baseDir` and `discoveryAdapters` (default: `[playwrightDiscoveryAdapter, pytestDiscoveryAdapter]`, filtered by `discovery.frameworks` and `discovery.languages`). It resolves to a `DiscoveryResult`: `testCases`, `suites`, `rootPath` (absolute), and the `DiscoveryRun` fields (`rootDir`, `scope`, `adapters`, `startedAt`, `durationMs`, `summary`, `diagnostics`, `omittedDiagnostics`). It does not throw for missing roots or bad files; those become diagnostics.
- `mergeDiscoveryResult(dataset, result)` returns a new `ReportDataset` (§11) that can be passed to `generateReport()`.
- `summary` counts: `filesScanned` (= `filesUnsupported + filesOutOfScope + filesSkipped + filesInspected`), `filesExcluded`, `directoriesExcluded`, `filesParsed`, `filesWithParseErrors`, `filesWithTests`, `testsDiscovered` and `suitesDiscovered`.
- The Playwright reporter exposes `reporter.getDiscoveryResult()`, and `playwrightAdapter.capabilities.supportsDiscovery` is `true`, with `playwrightAdapter.discovery.discover()` delegating to `discoverTests`.

**Adapter contract.** A discovery adapter implements `StaticDiscoveryAdapter`: `id`, `name`, `framework`, `languages`, `languageOf(relativePath)` (the language of a file it can handle, or `undefined`) and `discoverFile(input, context)`, which returns `{ status: 'parsed' | 'parse-error' | 'not-applicable', suites, tests, diagnostics }`. Adapters return plain definitions (titles, locations, tags, modifiers); the engine assigns IDs and builds the domain model, so identity rules stay in one place. `context.readFile()` reads other files inside the root (for import resolution), and `context.cache` is shared across files in one run.

## 14. Performance considerations

- Excluded directories are pruned before they are read.
- Files are read and parsed with a concurrency of 8; the parser is loaded lazily, only when discovery runs.
- Files that cannot contain Playwright declarations are rejected by a text check before parsing.
- Diagnostics are capped per code.
- Measured on a synthetic project (Windows 11, Node 24, built package): 3,803 files, of which 402 Playwright test files with 8,812 tests (one 1.6 MB generated file, one 25-level deep file, one oversized file) and 200 pytest modules with 2,000 tests, plus 3,200 other source files, 500 packages in an excluded `node_modules` and 300 files in an excluded `.venv`. Discovery took **about 0.6 s** on the first run and 0.4 s on a repeat run; the pytest share was about 0.2 s. See `tests/integration/discovery-performance.integration.test.ts` (timings inside the test runner are higher and vary with machine load).

## 15. Security considerations

- Project code is never executed: no `import()`, `require()`, `eval` or configuration loading of project files. Configuration comes from the reporter options only.
- File reads are confined to the real path of the root (plus the config directory for fixture resolution); symbolic links are not followed, so a link cannot redirect discovery outside the project.
- Oversized and binary files are skipped before parsing, and parser errors are contained per file.
- Discovered titles, file names and diagnostics are untrusted text. The report renders them as text only and keeps the existing Content Security Policy and data escaping.
- The report stores relative paths for discovery data; the Settings page does not show the absolute root.

## 16. Known limitations

- Only Playwright Test (JavaScript/TypeScript) and pytest (Python) are discovered. There is no discovery for JUnit, NUnit, xUnit, PHPUnit, RSpec, Jest, Vitest or other frameworks yet. pytest-specific limitations are listed in [pytest Support](pytest.md#5-static-discovery-behaviour-and-limitations).
- Tests declared in loops, helper functions or with computed titles are not discovered (§6). They still appear when executed.
- TypeScript path aliases (`paths` in `tsconfig.json`) and fixtures imported from packages are not resolved; tests using them produce `UNRESOLVED_TEST_IMPORT`.
- Discovery does not apply Playwright's `testMatch`, `testIgnore`, `grep` or project filters: a test excluded by them is shown as **not executed**, which is the purpose of the feature. Narrow the inventory with `discovery.scope: 'paths'`, `discovery.testMatch` and `discovery.exclude`.
- Per-project inventory is not available: a discovered test is one test case, regardless of how many projects would run it.
- Discovered tests are not run, and discovery is available only through the reporter and the `discoverTests()` API (there is no CLI).
