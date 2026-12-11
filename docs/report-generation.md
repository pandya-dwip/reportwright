# Report Generation

ReportWright turns a framework-independent `ReportDataset` into a standalone HTML report that opens directly from disk (`file://`), with no server, CDN, or network access.

![Report overview](./images/report-overview.png)

## 1. How report generation works

`generateReport(dataset, options)` runs these steps:

1. **Resolve configuration:** user options are merged with `DEFAULT_CONFIG` and validated with `resolveConfig`. Invalid values throw `ConfigValidationError`.
2. **Validate the dataset:** `validateReportDataset` runs (see §2). If it finds fatal problems, `generateReport` throws `ReportValidationError` and writes nothing.
3. **Prepare a JSON-safe copy:** `toJsonCompatible` deep-copies the dataset into plain JSON (see §3). Duplicate references (for example the same result ID listed twice) are removed. The caller's dataset is never modified.
4. **Prepare the output directory:** unsafe locations are refused (see §6).
5. **Process attachments:** files are copied into the report or recorded as metadata only, and every problem becomes a warning (see §5).
6. **Compute the summary:** counts, pass rate, flaky results, retries, duration, per-project and per-browser groups, and heuristic failure groups.
7. **Write the output:** the data is embedded in `index.html` and also written to `data/report.json`, next to the dashboard script and stylesheet.

The Playwright reporter calls `generateReport` automatically when a run ends (see the [Playwright integration guide](./integrations/playwright.md#12-automatic-report-generation)). The generator itself has no Playwright dependency, so any adapter that produces a `ReportDataset` can use it.

**Status definitions used by the report**

- **Pass rate:** `(passed + expectedFailure) / (total − skipped)`. It is shown as "—" when no result counts toward it.
- **Flaky:** the final status is `passed` and an earlier attempt in the same run `failed`, `timedOut`, or was `interrupted`.
- **Overall status:**
  - `interrupted` if any result was interrupted.
  - Otherwise `failed` if any result failed or timed out, or if there are global errors.
  - Otherwise `passed`.
  - `empty` when there are no results.

## 2. Dataset validation

`validateReportDataset(value: unknown)` returns `{ valid, errors, warnings }`. Each issue has a `code`, a `message`, and a `path` such as `results[id=res-1].testCaseId`.

| Severity    | Examples                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| :---------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Error**   | Missing or invalid metadata, `UNSUPPORTED_SCHEMA_VERSION`, non-array collections, `MISSING_ID`, `DUPLICATE_ID`, results that point to an unknown test case or execution (`RESULT_UNKNOWN_TEST_CASE` / `RESULT_UNKNOWN_EXECUTION`), `UNKNOWN_RESULT` in an execution, unknown suite parents, children, or test cases, `SUITE_PARENT_MISMATCH`, `SUITE_CYCLE`, `INVALID_STATUS`, empty attempt lists, invalid or duplicate attempt numbers |
| **Warning** | `DUPLICATE_REFERENCE`, invalid optional timestamps or durations, `UNKNOWN_SUITE` on a test case, `RESULT_NOT_LISTED` in its execution, `UNORDERED_ATTEMPTS`, `DUPLICATE_ATTACHMENT_ID`, `INVALID_ATTACHMENT`, `RETRY_COUNT_MISMATCH`                                                                                                                                                                                                     |

Errors make the dataset unusable, for example because relationships can't be resolved. Warnings are kept, and the report shows them on the **Report Settings** page.

## 3. Serialization format

The report document is plain JSON:

```jsonc
{
  "format": "reportwright-report",
  "schemaVersion": "1.1.0",
  "generator": {
    "name": "reportwright",
    "version": "0.1.0",
    "generatedAt": "2026-12-10T10:00:00.000Z",
  },
  "settings": { "title": "…", "theme": "light", "includePassedTests": true },
  "dataset": { "metadata": {}, "executions": [], "testCases": [], "suites": [], "results": [] },
  "assets": {
    "<attachment id>": { "status": "available", "href": "attachments/…", "previewText": "…" },
  },
  "summary": { "overallStatus": "failed", "results": { "total": 10, "counts": {}, "flaky": 2 } },
  "failureGroups": [{ "key": "…", "signature": "Error: …", "resultIds": ["…"] }],
  "warnings": [{ "code": "ATTACHMENT_FILE_MISSING", "message": "…", "path": "…" }],
}
```

`toJsonCompatible` makes the data safe to serialize:

- `Date` becomes an ISO string and `BigInt` becomes a string.
- `NaN` and `Infinity` become `null`.
- `undefined` properties are omitted, and `undefined` array items become `null`.
- Functions, symbols, binary buffers, `Map`/`Set`, and circular references are dropped. Each drop records an `UNSERIALIZABLE_VALUE` warning.

`parseReportDocument(json)` safely reads a `data/report.json` back:

- It never evaluates the input.
- It checks the format marker and the schema version.
- It re-validates the dataset.
- It throws `ReportValidationError` on anything malformed.

When the JSON is embedded in `index.html`, it sits inside `<script type="application/json">`. `<`, `>`, `&`, U+2028, and U+2029 are escaped there, so test data can't close the tag or inject markup.

## 4. Schema versioning

The schema follows `MAJOR.MINOR.PATCH`, and the current version is `CURRENT_REPORT_SCHEMA_VERSION` (`1.1.0`). Version 1.1.0 added the optional `dataset.discovery` (the static discovery run: root, scope, adapters, counts and diagnostics) and `summary.discovery` (discovery coverage, or `null`); 1.0.0 documents remain readable. `isCompatibleSchemaVersion` accepts any version with the same MAJOR number:

- MINOR and PATCH changes must stay backward compatible (additive, optional fields).
- A MAJOR change is breaking, and validation rejects it with `UNSUPPORTED_SCHEMA_VERSION`.

## 5. Asset management

`attachments.mode` controls how attachment files reach the report:

| Mode             | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| :--------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy` (default) | Files and in-memory bodies are copied into `<outputDir>/<attachments.outputDir>/`. The report is self-contained and portable.                                                                                                                                                                                                                                                                                                                                                            |
| `link`           | The report references the original files by relative path, computed from `outputDir` and the attachment path as given (not their real paths, so 8.3 short names, symlinked folders and drive-letter case cannot distort it). Nothing is copied, so the report breaks if it is moved. Records `ATTACHMENTS_LINKED`. A file on a different drive than the report cannot be reached by a relative path: it gets status `failed` and the warning `ATTACHMENT_LINK_UNAVAILABLE` (use `copy`). |
| `inline`         | Not supported yet: it behaves like `copy` and records `ATTACHMENT_MODE_UNSUPPORTED`.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `enabled: false` | Nothing is copied. Attachment metadata is still shown.                                                                                                                                                                                                                                                                                                                                                                                                                                   |

Every attachment gets an asset status that the report shows:

| Status          | Meaning                                                                                                                                                              |
| :-------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `available`     | Copied into the report; previews and downloads work.                                                                                                                 |
| `linked`        | Referenced in place (`link` mode).                                                                                                                                   |
| `metadata-only` | No file to show: attachments are disabled, or the attachment had no path and no body.                                                                                |
| `missing`       | The source file does not exist (`ATTACHMENT_FILE_MISSING`).                                                                                                          |
| `too-large`     | The file is larger than `attachments.maxFileSizeBytes` (`ATTACHMENT_TOO_LARGE`).                                                                                     |
| `failed`        | The file could not be read or copied (`ATTACHMENT_READ_FAILED` / `ATTACHMENT_COPY_FAILED`), or, in `link` mode, is on another drive (`ATTACHMENT_LINK_UNAVAILABLE`). |

**Safety rules**

- **Containment:** every write is checked to stay inside the report directory. An `attachments.outputDir` that escapes it is rejected.
- **Safe names:** copied files get sanitized names (`<id>-<name>.<ext>`). Source paths are never reused as output paths, so `../` in an attachment name or path can't escape.
- **Symlinks:** source files are resolved with `realpath` and must be regular files. Sources that aren't (`ATTACHMENT_NOT_A_FILE`) or contain NUL bytes (`ATTACHMENT_INVALID_PATH`) are rejected.
- **No overwrites:** files are created exclusively (`COPYFILE_EXCL` / `wx`), so nothing is ever overwritten.
- **Duplicates:** the same source file is copied only once. A duplicate attachment ID is renamed (`id~2`) so each attachment keeps its own asset entry.
- **Active content:** HTML, SVG, XML, and JavaScript attachments are stored with an extra `.txt` extension. Opening them shows their source and never runs it inside the report's origin.
- **Path handling:** the attachment's `relativePath` is rewritten to its path inside the report. The original is kept in `metadata.sourceRelativePath`.
- **Text previews:** text and JSON attachments get an embedded preview of up to 64 KiB each, within an 8 MiB budget per report. Truncated previews are labelled as truncated. Images and videos are previewed from the copied file. Other types show a download link only, never an invented preview.

## 6. Output directory structure

```text
reportwright-report/          # options.outputDir, resolved against baseDir
├── index.html                # the report: open this file
├── data/report.json          # the same report document, for tooling
├── assets/css/report.css
├── assets/js/report.js
├── attachments/              # copied attachments (attachments.outputDir)
├── README.txt
└── .reportwright             # marker: this directory was created by ReportWright
```

- **Relative paths:** a relative `outputDir` is resolved against `baseDir`, which defaults to `process.cwd()`. The Playwright reporter sets `baseDir` to the directory containing `playwright.config`.
- **Unsafe directories:** generation refuses an `outputDir` that is the filesystem root, the working directory, `baseDir`, or the home directory, or any directory that contains one of them. Symbolic links and junctions are resolved first, so a link pointing at one of these directories is refused too.
- **Cleaning:** `report.cleanOutputDir` (default `true`) deletes the previous report first, but only if the directory is empty or contains the `.reportwright` marker. A directory holding anything else is never deleted. Generation fails with `ReportGenerationError` instead.
- **Version control:** add the report directory to `.gitignore`.

## 7. Offline behavior

The report is built for `file://` and works without a network connection:

- **One local script:** all JavaScript is a single local classic script (`assets/js/report.js`). ES modules and `fetch()` are blocked on `file://`, so neither is used.
- **Embedded data:** the data is read from the embedded JSON. No CDNs, web fonts (the system font stack is used), analytics, or remote images.
- **Content Security Policy:** a strict CSP blocks every network connection, inline script, inline style, frame, object, and form target:

  ```text
  default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self';
  connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'
  ```

- **Safe rendering:** test data is rendered with `textContent` and DOM APIs, never `innerHTML`. Attachment links must be plain relative URLs: `javascript:`, `data:`, `http:`, protocol-relative, and other scheme URLs are refused.
- **Saved preferences:** the theme preference is stored in `localStorage` when the browser allows it for `file://`. Otherwise it applies only to the current view.

## 8. Programmatic API

```ts
import { generateReport, ReportValidationError } from 'reportwright';

const result = await generateReport(dataset, {
  title: 'Nightly regression',
  projectName: 'storefront',
  outputDir: 'reports/nightly', // relative to baseDir
  baseDir: process.cwd(),
  theme: 'light', // 'light' (default) | 'dark' | 'system'
  report: { cleanOutputDir: true, includePassedTests: true },
  attachments: { mode: 'copy', maxFileSizeBytes: 50 * 1024 * 1024 },
  // attachmentBodies: new Map([[attachmentId, bytes]]), // in-memory attachment bodies
});

console.log(result.indexHtmlPath); // absolute path to index.html
console.log(result.summary.overallStatus, result.warnings.length);
```

- **Errors:**
  - `ReportValidationError` (with `issues`) means the dataset is invalid.
  - `ReportGenerationError` means the output directory is unsafe or the dashboard assets are missing.
  - `ConfigValidationError` means the options are invalid.
- **Helpers:** `validateReportDataset`, `toJsonCompatible`, `parseReportDocument`, `computeReportSummary`, `computeFailureGroups`, and `isFlakyResult` are also exported.

## 9. Attachment limitations

- **Attachments are files, not inline data:** `inline` mode is not implemented. Copied attachments sit next to `index.html`, so keep the whole folder together when sharing a report.
- **Traces:** Playwright traces can't be opened inside the report. It offers a download and the `npx playwright show-trace <file>` command.
- **Previews:** HTML and SVG attachments are shown as source text. Unknown binary types are download-only.
- **Size limits:** files over `maxFileSizeBytes` are not copied. Text previews stop at 64 KiB per file and 8 MiB per report.
- **`link` mode:** linked attachments break when the report is moved and may not open, depending on how the browser handles `file://` paths outside the report folder.

## 10. Known limitations

- **Single run:** each report covers one run. There is no history, trend analysis, or cross-run flaky detection. A Playwright run and a pytest run (see [pytest Support](pytest.md)) produce separate reports.
- **Heuristic failure groups:** groups match errors with the same name and first message line. Matching errors are a shared symptom, not a proven shared root cause, and the report says so.
- **Large reports:** all data is embedded in `index.html`. Tables paginate, failure and flaky lists show 100 entries at a time (failure groups 50 at a time) behind a **Show more** button, and steps and attachment previews render on demand. Runs with tens of thousands of results produce a large HTML file: a 6,000-result report is about 7 MB, and a 30,000-result report is about 37 MB. Measured in Chromium over `file://` for 30,000 results: generation about 0.5 s, first render about 0.5 s, search about 25 ms, page switches under 70 ms.
- **Saved theme:** browsers that block `localStorage` on `file://` don't remember the theme choice.
- **Discovery:** `generateReport` does not scan source files itself. The Playwright reporter merges static discovery into the dataset first; when calling the API directly, use `discoverTests` and `mergeDiscoveryResult` (see [Test Discovery](test-discovery.md)). A `dataset.discovery` that is not an object with `summary`, `diagnostics` and `adapters` is rejected with `INVALID_DISCOVERY`.
