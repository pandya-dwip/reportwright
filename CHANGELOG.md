# Changelog

All notable changes to ReportWright are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/) from v1.0.0.

## [1.0.0] - Unreleased

First stable release. The public API (every export of the package root, listed in [docs/api.md](docs/api.md)) and report schema `1.x` are now covered by Semantic Versioning.

### Added

- **Playwright reporter** (`reporter: [['reportwright/playwright', options]]`): collects every project, retry attempt, step, error, attachment and annotation during the run and writes the report at the end.
- **pytest support:** `importPytestResults` imports pytest's JUnit XML (`xunit1` and `xunit2`), including parametrized tests, skips, xfail/xpass, errors, collection errors, `pytest-rerunfailures` reruns and captured output.
- **Static test discovery** for Playwright (JavaScript/TypeScript) and pytest (Python): lists tests that exist in the code but did not run, with diagnostics for dynamic declarations, and a discovery coverage figure.
- **Offline HTML report:** overview, test cases with search and filters, test detail with attempt history, steps and attachments, failures and flaky analysis, executions, attachments, and settings. Works over `file://` with a strict Content Security Policy and no network access.
- **Framework-independent core:** data model, configuration resolution, stable cross-platform test IDs, status/duration/timestamp normalization, report schema versioning (`1.1.0`, reading `1.x`), and an explicit adapter registry.
- **Local preview:** `npx reportwright preview [dir] [--port N] [--host H]` serves a generated report at `http://127.0.0.1:41783/` using only Node built-ins. It never runs tests or changes the report, refuses paths and links outside the report folder, stops with a clear error when the port is taken (no automatic fallback), and warns when bound to a non-loopback address.
- `DEFAULT_EXCLUDES` is exported, as the documentation already described.
- **`reportwright/playwright` entry point** for everything Playwright-specific; the package root (`reportwright`) is framework-independent and its type declarations no longer reference `@playwright/test`, so pytest-only and API-only TypeScript projects compile without Playwright and without `skipLibCheck`.
- API reference (`docs/api.md`), CI workflow (Node 22 and 24 on Linux and Windows, Node 26 on Linux), and `npm run check:package`, which installs the packed tarball and checks ESM, CommonJS and TypeScript consumers with and without Playwright, the `reportwright` command, and a real Playwright run using the packed reporter.

### Changed

- **Breaking:** the Playwright reporter and adapter moved from the package root to `reportwright/playwright`. Use `reporter: [['reportwright/playwright', options]]` instead of `[['reportwright', options]]`, and import `createPlaywrightReporter`, `playwrightAdapter`, `registerPlaywrightAdapter`, `ReportWrightPlaywrightReporter` and the `Playwright*` types from `reportwright/playwright`. The root has no default export any more. See [Migrating from 0.x](docs/api.md#migrating-from-0x).
- **Breaking:** Node.js 22 or later is required (`engines: >=22`); Node.js 20 reached end-of-life in April 2026.

- The Failures page shows failure groups 50 at a time and results 100 at a time, behind a **Show more** button. A 30,000-result report now opens this page in about 65 ms instead of about 3 s.
- Package metadata: description, keywords, repository, homepage and bug tracker; `CHANGELOG.md` is included in the package; `prepack` builds from a clean `dist/`.
- Development dependency `vitest` upgraded from 3.2 to 4.1 (fixes critical and moderate advisories in vitest, `@vitest/mocker` and `tinypool`; no effect on the published package).

### Fixed

- **Windows (8.3 short names), macOS (`/var` → `/private/var`), symlinked folders:** discovery did not skip the report output directory when its path named the same folder differently from the real path the scanner walks, so tests inside a previous report could be discovered. Excluded directories are now compared as real paths.
- **`attachments.mode: 'link'`:** hrefs were computed from the attachment's real path but the report folder's given path, so the same kind of alias produced long detours such as `../../../../../../runneradmin/…`. Both sides now use the given paths. A file on another drive still cannot be linked; it now also records the warning `ATTACHMENT_LINK_UNAVAILABLE`.

- **Security:** an `outputDir` that is a symbolic link or junction to the project, working or home directory (or one of their parents) is now refused. Previously only the literal path was checked, so a link could direct report files into a protected directory.
- **Security / robustness:** a JUnit XML document nested thousands of levels deep crashed the import with a stack overflow. Nesting deeper than 256 levels is now reported as `JUNIT_MALFORMED_XML`.
- **Performance:** importing JUnit XML written on a single line (pytest's default) took quadratic time: 40,000 test cases took about 9 s. Import is now linear (about 0.3 s), and file-existence checks are made once per path instead of once per test case.
- Failure signatures longer than 300 characters ended in a garbled `â€¦` instead of `…`.
