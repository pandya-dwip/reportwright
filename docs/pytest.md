# pytest Support

ReportWright supports Python projects tested with [pytest](https://docs.pytest.org/) in two independent ways:

| Capability           | How it works                                                                                                         |
| :------------------- | :------------------------------------------------------------------------------------------------------------------- |
| **Static discovery** | Reads `test_*.py` and `*_test.py` files and lists the tests declared in them, without importing or running anything. |
| **Execution import** | Reads the JUnit XML report pytest writes with `--junitxml` and turns it into ReportWright results.                   |

ReportWright never launches pytest. You run pytest as usual, then import its report into the same offline HTML dashboard used for Playwright.

| Framework  | Discovery                      | Execution                                       |
| :--------- | :----------------------------- | :---------------------------------------------- |
| Playwright | Static (JavaScript/TypeScript) | Live collection through the Playwright reporter |
| pytest     | Static (Python)                | Import of pytest's JUnit XML report             |

![Test Cases page for an imported pytest run](images/report-pytest.png)

## 1. Prerequisites

- Node.js `>= 22` and the `reportwright` package (its root entry point; Playwright is not needed). No Python package needs to be installed for ReportWright.
- pytest itself, for running your tests. The JUnit XML writer is built into pytest; no plugin is required. Tested with pytest 9.0 on Python 3.14.

## 2. Running pytest and producing JUnit XML

Run pytest from your project root with `--junitxml`:

```bash
pytest --junitxml=reports/junit.xml -o junit_family=xunit1 -o junit_logging=system-out
```

| Option                            | Needed?     | Why                                                                                                                                                  |
| :-------------------------------- | :---------- | :--------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--junitxml=reports/junit.xml`    | Yes         | Writes the report ReportWright imports.                                                                                                              |
| `-o junit_family=xunit1`          | Recommended | Adds each test's `file` and `line`. Without it (the default `xunit2`), ReportWright maps class paths to files by checking which files exist; see §6. |
| `-o junit_logging=system-out`     | Optional    | Includes captured `print()` output, shown as a `stdout` attachment on the test.                                                                      |
| `--continue-on-collection-errors` | Optional    | By default pytest runs **no tests** when any module fails to import. With this flag the other tests run, and the import error is still reported.     |

The same settings can live in `pytest.ini` or `pyproject.toml`:

```ini
[pytest]
junit_family = xunit1
junit_logging = system-out
```

## 3. Importing the report into ReportWright

```ts
import { generateReport, importPytestResults } from 'reportwright';

const { dataset, attachmentBodies } = await importPytestResults({
  junitXmlPath: 'reports/junit.xml', // relative to rootDir
  rootDir: process.cwd(), // pytest's rootdir: where pytest.ini / pyproject.toml is
  title: 'Users API',
  projectName: 'users-api',
});

const { indexHtmlPath } = await generateReport(dataset, {
  outputDir: 'reportwright-report',
  attachmentBodies, // captured stdout/stderr
});
console.log(`Report: ${indexHtmlPath}`);
```

Save this as a script (for example `scripts/pytest-report.mjs`) and run it with `node` after pytest, locally or in CI. pytest's exit code is unaffected.

- **`rootDir`** must be pytest's rootdir, because the paths in the JUnit XML are relative to it. Static discovery scans the same directory, so discovered and executed tests get the same identity. `discovery.rootDir` is not used by the importer.
- **`junitXml`** accepts the XML text instead of a path.
- **Options** are the standard ReportWright configuration (`title`, `projectName`, `discovery`, `exclude`, …), plus `executionId` and `reportId`.
- **Result**: `{ dataset, attachmentBodies, discovery }`. `dataset` is a regular `ReportDataset`; `discovery` is the static discovery result, when it ran.

**Adapter registry.** `pytestAdapter` implements the common `TestFrameworkAdapter` contract (`supportsDiscovery` and `supportsExecution` are both `true`); `registerPytestAdapter(registry)` adds it to an `AdapterRegistry`. `pytestAdapter.execution.normalizeExecution({ executionId, config, rawData: { junitXml, rootDir } })` converts XML without discovery, and `pytestAdapter.discovery.discover({ rootDir, config })` runs discovery without XML.

## 4. Supported pytest patterns (static discovery)

Discovery follows pytest's default collection rules:

| Pattern                                                                                   | Discovered as                                                                                                                                                           |
| :---------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Files `test_*.py` and `*_test.py`                                                         | Test modules. Other `.py` files (helpers, `conftest.py`) are not parsed.                                                                                                |
| Module functions named `test*` (including `async def`)                                    | Tests                                                                                                                                                                   |
| Classes named `Test*` and their `test*` methods                                           | A suite and its tests                                                                                                                                                   |
| `Test*` classes nested in test classes                                                    | Nested suites (`TestOuter > TestInner > test_x`)                                                                                                                        |
| `unittest.TestCase` subclasses (any name)                                                 | A suite and its `test*` methods                                                                                                                                         |
| Test classes inheriting from a test class in the same file                                | Inherited tests listed under the subclass, as pytest runs them                                                                                                          |
| `@pytest.mark.<name>` on functions and classes, and `pytestmark` at module or class level | `skip`, `skipif`, `xfail` and `parametrize` are shown as modifiers; `usefixtures` and `filterwarnings` are ignored; any other marker becomes a tag (`slow`, `smoke`, …) |
| `import pytest as pt`, `from pytest import mark`, `from pytest import mark as m`          | Marker aliases are followed                                                                                                                                             |

Not collected, as in pytest: functions decorated with `@pytest.fixture`, classes with an `__init__` method (`PYTEST_CLASS_NOT_COLLECTED`), and modules or classes that set `__test__ = False`.

Test locations follow pytest: a decorated test starts at its first decorator.

## 5. Static discovery behaviour and limitations

- Files are parsed with [`@lezer/python`](https://github.com/lezer-parser/python), a pure-JavaScript parser. No Python interpreter is used, and project files, `conftest.py`, plugins and configuration are never imported or executed.
- A file with a syntax error produces `PARSE_ERROR` and contributes no tests. The parser also rejects arbitrary expressions used as decorators (PEP 614, for example `@buttons[0].clicked`); such files are reported the same way.
- pytest decides some tests at import time, which a static reader cannot do. These are reported and not guessed:

| Pattern                                                            | Result                                                                  |
| :----------------------------------------------------------------- | :---------------------------------------------------------------------- |
| `def test_x` inside `if`, `for`, `while`, `try`, `with` or `match` | `DYNAMIC_DECLARATION`; not discovered                                   |
| `test_x = make_test()`                                             | `DYNAMIC_DECLARATION`; not discovered                                   |
| `def test_x` defined twice in one scope                            | `SHADOWED_TEST_DEFINITION`; only the last one is kept, as in pytest     |
| A test class inheriting from a class in another module             | `INHERITED_TESTS_UNRESOLVED` (info); inherited tests are not discovered |
| Tests created with `exec()`, `globals()`, or plugins               | Not visible to static discovery; no diagnostic                          |

When such tests run, they still appear in the report from the JUnit XML, marked **Not discovered**.

- Custom collection settings (`python_files`, `python_classes`, `python_functions`, `testpaths`, `norecursedirs` in pytest configuration) are not read, because configuration is never evaluated. Use ReportWright's `discovery.exclude` (or `discovery.scope: 'paths'` with `discovery.testMatch`) to narrow discovery.
- Virtual environments and caches are skipped by default: `.venv`, `venv`, `site-packages`, `__pycache__`, `.tox`, `.nox`, `.pytest_cache` (in addition to the general excludes in [Test Discovery](test-discovery.md#9-exclusion-behavior)).

## 6. Execution import: JUnit XML mapping

| JUnit XML                                                  | ReportWright                                                                                 |
| :--------------------------------------------------------- | :------------------------------------------------------------------------------------------- |
| `<testcase>` with no outcome element                       | `passed`                                                                                     |
| `<failure>`                                                | `failed` (framework status `failed`)                                                         |
| `<error>` (setup or teardown error)                        | `failed` (framework status `error`)                                                          |
| `<skipped type="pytest.skip">`                             | `skipped`; the reason is shown as an annotation                                              |
| `<skipped type="pytest.xfail">`                            | `expectedFailure` (framework status `xfail`); the reason is shown                            |
| `message` attribute and element text                       | Error message and traceback; colour codes are removed                                        |
| Last traceback line (`tests/test_x.py:12: AssertionError`) | Error name and location                                                                      |
| `time`                                                     | Duration                                                                                     |
| `<properties>` (`record_property`)                         | Annotations on the attempt                                                                   |
| `<system-out>` / `<system-err>`                            | `stdout` / `stderr` text attachments (empty capture sections are dropped)                    |
| `<testsuite timestamp>`, `time`, `hostname`                | Run start, duration, and host                                                                |
| `<testcase classname="">` with an error                    | A collection error: listed under global errors with `PYTEST_COLLECTION_ERROR`, not as a test |

**Identity.** pytest writes `classname="tests.api.test_users.TestLogin"` and `name="test_ok"`. ReportWright derives the file (`tests/api/test_users.py`), the class hierarchy (`TestLogin`) and the test title, and computes the same stable ID as static discovery. With `xunit1` the `file` attribute gives the file directly. With `xunit2` the dotted path is matched against discovered files and files that exist under `rootDir`; if neither matches, trailing `Test*` segments are taken as classes and `PYTEST_FILE_INFERRED` is reported. The pytest node ID (`tests/api/test_users.py::TestLogin::test_ok`) is shown as the framework test ID.

**Retries.** JUnit XML has no retry element. When a test appears more than once (as `pytest-rerunfailures` writes it), each entry becomes an attempt. That plugin does not record the failure of earlier attempts, so those attempts are shown with status `unknown` (framework status `rerun`), not as passed, and `JUNIT_RERUN_WITHOUT_DETAILS` is reported. A test whose teardown also fails is written twice by pytest; the teardown error is added to the same attempt.

**Not available in JUnit XML** and therefore not shown: per-test start times (every test shows the run start), the operating system (`unknown`), the Python and pytest versions, markers on executed tests (taken from discovery when it ran), and the distinction between a passing `xfail(strict=False)` test and a normal pass.

**Safety and size.** The XML reader never expands DTD entities or loads external resources: a `DOCTYPE` is skipped, and a reference to a DTD-declared or unknown entity is reported as `JUNIT_MALFORMED_XML`, and elements nested more than 256 levels deep are refused. Import time grows linearly with the file; a 4.8 MB report with 50,000 test cases imports in about 0.5 s. The whole file is read into memory, so very large reports need correspondingly more memory.

## 7. Parametrized test identity

pytest runs one test per parameter set and names it `test_add[1-2]`. The source declares one function, `test_add`, and its parameter IDs (values, `ids=`, `pytest.param(id=...)`, fixture `params`, or `pytest_generate_tests`) can only be known by running Python. ReportWright therefore:

- discovers `test_add` once, with a `parametrize` modifier when the decorator is present;
- imports each executed instance as its own test case (`test_add[1-2]`, `test_add[3-4]`), with its parameter ID in `metadata.parameterId`;
- when instances of a discovered function were executed, replaces the function with those instances, which count as discovered and executed. This also covers fixture parameters;
- when no instance ran, keeps `test_add` as **one** discovered, unexecuted test.

As a result, the coverage figure counts executed instances individually and unexecuted parametrized functions once, while the Settings page's "Tests discovered" counts functions. Instances are matched only by file, class path and the exact function name before `[`; nothing else is merged.

## 8. Diagnostics

Import problems are recorded in `dataset.diagnostics` (shown on the Settings page) instead of throwing:

| Code                          | Meaning                                                                               |
| :---------------------------- | :------------------------------------------------------------------------------------ |
| `JUNIT_FILE_NOT_FOUND`        | The JUnit XML file does not exist; the report lists discovered tests only.            |
| `JUNIT_READ_ERROR`            | The file could not be read.                                                           |
| `JUNIT_MALFORMED_XML`         | The XML is broken; test cases read completely before the error are imported.          |
| `JUNIT_INCOMPLETE`            | The XML ends early (for example pytest was killed); complete test cases are imported. |
| `JUNIT_UNKNOWN_FORMAT`        | The root element is neither `<testsuites>` nor `<testsuite>`.                         |
| `JUNIT_NO_TIMESTAMP`          | No run timestamp; the report file's modification time is used.                        |
| `JUNIT_INVALID_TESTCASE`      | A `<testcase>` without a name was skipped.                                            |
| `JUNIT_UNRESOLVED_TESTCASE`   | A test case could not be mapped to a file and was skipped.                            |
| `PYTEST_FILE_INFERRED`        | Files were inferred from class paths by naming convention (use `xunit1`).             |
| `PYTEST_COLLECTION_ERROR`     | A module could not be collected; its tests did not run.                               |
| `JUNIT_RERUN_WITHOUT_DETAILS` | Earlier attempts of rerun tests have no recorded outcome.                             |
| `DISCOVERY_FAILED`            | Static discovery failed; the execution data was imported alone.                       |

Static discovery diagnostics (`PARSE_ERROR`, `DYNAMIC_DECLARATION`, `SHADOWED_TEST_DEFINITION`, `PYTEST_CLASS_NOT_COLLECTED`, `INHERITED_TESTS_UNRESOLVED`, …) are listed in the report's Test discovery section; see [Test Discovery](test-discovery.md#12-discovery-diagnostics).

## 9. Unsupported features

- Running pytest, or re-running tests, from ReportWright.
- One report that combines a Playwright run and a pytest run: each report covers one run. Use `discovery.frameworks` to list tests of both frameworks in one inventory (see [Test Discovery](test-discovery.md#7-configuration-options)).
- pytest's own JSON or result-log formats, and plugins' custom XML elements.
- `--junitprefix`: a prefixed `classname` cannot be mapped to a file.
- Reading pytest configuration (`python_files`, `python_classes`, `python_functions`, custom markers registration).
- Doctests and test items defined by plugins (YAML, notebooks) are not discovered statically, and their import from JUnit XML has not been tested.
