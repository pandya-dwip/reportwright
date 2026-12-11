import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { resolveConfig } from '../core/config/resolve.js';
import { createStableTestCaseId } from '../core/identity/stable-id.js';
import type { TestLanguage } from '../core/models/common.js';
import type {
  DiscoveryDiagnostic,
  DiscoveryRun,
  DiscoveryScanSummary,
} from '../core/models/discovery.js';
import type { TestCase } from '../core/models/test-case.js';
import type { TestSuite } from '../core/models/test-suite.js';
import { playwrightDiscoveryAdapter } from './adapters/playwright.js';
import { pytestDiscoveryAdapter } from './adapters/pytest.js';
import { createGlobMatcher } from './glob.js';
import { isInside, readSourceFile, scanDirectory, type ScannedFile } from './scanner.js';
import type {
  DiscoverTestsOptions,
  DiscoveryResult,
  FileDiscoveryContext,
  FileDiscoveryOutput,
  StaticDiscoveryAdapter,
  StaticSuiteDefinition,
} from './types.js';

/** Diagnostics kept per code; the rest are counted in `omittedDiagnostics`. */
const DIAGNOSTICS_PER_CODE = 50;
const READ_CONCURRENCY = 8;
/** Discovery adapters used when `discoveryAdapters` is not given. */
export const BUILT_IN_DISCOVERY_ADAPTERS: readonly StaticDiscoveryAdapter[] = Object.freeze([
  playwrightDiscoveryAdapter,
  pytestDiscoveryAdapter,
]);

/** Extensions of languages no active adapter handled, reported once in aggregate. */
const OTHER_LANGUAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  '.py': 'Python',
  '.java': 'Java',
  '.kt': 'Kotlin',
  '.cs': 'C#',
  '.php': 'PHP',
  '.rb': 'Ruby',
  '.go': 'Go',
};

class DiagnosticLog {
  readonly kept: DiscoveryDiagnostic[] = [];
  omitted = 0;
  private readonly perCode = new Map<string, number>();

  add(diagnostic: DiscoveryDiagnostic): void {
    const count = (this.perCode.get(diagnostic.code) ?? 0) + 1;
    this.perCode.set(diagnostic.code, count);
    if (count > DIAGNOSTICS_PER_CODE) {
      this.omitted += 1;
    } else {
      this.kept.push(diagnostic);
    }
  }
}

function emptySummary(): { -readonly [K in keyof DiscoveryScanSummary]: number } {
  return {
    filesScanned: 0,
    filesExcluded: 0,
    directoriesExcluded: 0,
    filesUnsupported: 0,
    filesOutOfScope: 0,
    filesSkipped: 0,
    filesInspected: 0,
    filesParsed: 0,
    filesWithParseErrors: 0,
    filesWithTests: 0,
    testsDiscovered: 0,
    suitesDiscovered: 0,
  };
}

/** Runs `worker` over `items` with at most `limit` in flight, keeping results in input order. */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const run = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

/** Root directory shown in reports: relative to the base directory when inside it. */
function displayRoot(rootPath: string, baseDir: string): string {
  if (!isInside(baseDir, rootPath)) {
    return rootPath;
  }
  const relative = path.relative(baseDir, rootPath).replaceAll('\\', '/');
  return relative === '' ? '.' : relative;
}

/** Deterministic suite ID for a statically discovered suite (file-level when `titlePath` is empty). */
function staticSuiteId(framework: string, relativeFilePath: string, titlePath: readonly string[]) {
  const payload = JSON.stringify(['static', framework, relativeFilePath, titlePath]);
  return `suite_${createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 20)}`;
}

/** Turns one file's declaration tree into `TestCase`/`TestSuite` entities with stable identities. */
function buildFileEntities(
  file: ScannedFile,
  adapter: StaticDiscoveryAdapter,
  language: TestLanguage,
  output: FileDiscoveryOutput,
  discoveredAt: string,
  log: DiagnosticLog,
): { testCases: TestCase[]; suites: TestSuite[] } {
  const testCases: TestCase[] = [];
  const suites: TestSuite[] = [];
  const usedSuiteIds = new Set<string>();
  const firstLineById = new Map<string, number>();
  const { relativeFilePath, filePath } = file;
  const framework = adapter.framework;

  /** Suites are pushed before their children; the ID arrays are filled while descending. */
  const addSuite = (
    titlePath: readonly string[],
    parentSuiteId: string | undefined,
    definition: StaticSuiteDefinition | undefined,
  ): { id: string; childSuiteIds: string[]; testCaseIds: string[] } => {
    const baseId = staticSuiteId(framework, relativeFilePath, titlePath);
    let id = baseId;
    for (let n = 2; usedSuiteIds.has(id); n += 1) {
      id = `${baseId}~${String(n)}`; // two suites with the same title in the same parent
    }
    usedSuiteIds.add(id);
    const suite = { id, childSuiteIds: [] as string[], testCaseIds: [] as string[] };
    suites.push({
      ...suite,
      title: definition?.title ?? relativeFilePath,
      ...(definition !== undefined ? { fullTitle: titlePath.join(' > ') } : {}),
      ...(parentSuiteId !== undefined ? { parentSuiteId } : {}),
      filePath,
      relativeFilePath,
      framework,
      language,
      ...(definition !== undefined
        ? { sourceLocation: { filePath: relativeFilePath, ...definition.location } }
        : {}),
      metadata:
        definition === undefined
          ? { kind: 'file' }
          : {
              kind: 'suite',
              ...(definition.modifiers.length > 0 ? { modifiers: [...definition.modifiers] } : {}),
            },
    });
    return suite;
  };

  const addLevel = (
    level: Pick<StaticSuiteDefinition, 'suites' | 'tests'>,
    hierarchy: readonly string[],
    suite: { id: string; childSuiteIds: string[]; testCaseIds: string[] },
  ): void => {
    for (const test of level.tests) {
      const fullTitle = [...hierarchy, test.title].join(' > ');
      const identity = { framework, relativeFilePath, suiteHierarchy: hierarchy, fullTitle };
      let id = createStableTestCaseId(identity);
      const firstLine = firstLineById.get(id);
      if (firstLine !== undefined) {
        // Same rule as execution collection: a duplicate is disambiguated by its location.
        log.add({
          code: 'DUPLICATE_TEST_DEFINITION',
          severity: 'warning',
          message: `Test "${fullTitle}" is declared more than once in this file (first at line ${String(firstLine)}); the copies are told apart by their location.`,
          relativeFilePath,
          location: { filePath: relativeFilePath, ...test.location },
          adapterId: adapter.id,
        });
        id = createStableTestCaseId({ ...identity, sourceLocation: test.location });
      } else {
        firstLineById.set(id, test.location.line);
      }
      suite.testCaseIds.push(id);
      testCases.push({
        id,
        stableId: id,
        title: test.title,
        fullTitle,
        filePath,
        relativeFilePath,
        language,
        framework,
        suiteHierarchy: [...hierarchy],
        suiteId: suite.id,
        tags: [...test.tags],
        sourceLocation: { filePath: relativeFilePath, ...test.location },
        discovery: {
          discoveredAt,
          sourceAvailable: true,
          discoverySource: 'static',
          adapterId: adapter.id,
          ...(test.modifiers.length > 0 ? { metadata: { modifiers: [...test.modifiers] } } : {}),
        },
      });
    }
    for (const child of level.suites) {
      const titlePath = [...hierarchy, child.title];
      const childSuite = addSuite(titlePath, suite.id, child);
      suite.childSuiteIds.push(childSuite.id);
      addLevel(child, titlePath, childSuite);
    }
  };

  addLevel(output, [], addSuite([], undefined, undefined));
  const position = (testCase: TestCase): number =>
    (testCase.sourceLocation?.line ?? 0) * 1e6 + (testCase.sourceLocation?.column ?? 0);
  testCases.sort((a, b) => position(a) - position(b)); // source order
  return { testCases, suites };
}

/**
 * Discovers tests by statically analyzing source files below `discovery.rootDir`. Source files are
 * parsed, never imported or executed. Filesystem problems become diagnostics; the function only
 * throws for invalid configuration (`ConfigValidationError`).
 */
export async function discoverTests(options: DiscoverTestsOptions = {}): Promise<DiscoveryResult> {
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const { baseDir: baseOption, discoveryAdapters, ...userConfig } = options;
  const config = resolveConfig(userConfig);
  const baseDir = path.resolve(baseOption ?? process.cwd());
  const rootPath = path.resolve(baseDir, config.discovery.rootDir ?? '.');
  const { frameworks, languages, scope } = config.discovery;
  const adapters = (discoveryAdapters ?? BUILT_IN_DISCOVERY_ADAPTERS).filter(
    (adapter) =>
      (frameworks === undefined || frameworks.includes(adapter.framework)) &&
      (languages === undefined ||
        adapter.languages.some((language) => languages.includes(language))),
  );

  const log = new DiagnosticLog();
  const summary = emptySummary();
  const isExcluded = createGlobMatcher([...config.exclude, ...config.discovery.exclude]);
  const inTestMatch = createGlobMatcher(config.discovery.testMatch);
  const scan = await scanDirectory({
    rootDir: rootPath,
    isExcluded,
    excludedDirs: [path.resolve(baseDir, config.outputDir)],
  });
  scan.diagnostics.forEach((diagnostic) => {
    log.add(diagnostic);
  });
  summary.filesExcluded = scan.filesExcluded;
  summary.directoriesExcluded = scan.directoriesExcluded;
  summary.filesScanned = scan.files.length + scan.entriesSkipped;
  summary.filesSkipped = scan.entriesSkipped;

  // Classify files before reading any of them.
  const candidates: {
    file: ScannedFile;
    adapter: StaticDiscoveryAdapter;
    language: TestLanguage;
  }[] = [];
  const otherLanguages = new Map<string, number>();
  for (const file of scan.files) {
    let match: { adapter: StaticDiscoveryAdapter; language: TestLanguage } | undefined;
    for (const adapter of adapters) {
      const language = adapter.languageOf(file.relativeFilePath);
      if (language !== undefined) {
        match = { adapter, language };
        break;
      }
    }
    if (match === undefined) {
      summary.filesUnsupported += 1;
      const language =
        OTHER_LANGUAGE_EXTENSIONS[path.posix.extname(file.relativeFilePath).toLowerCase()];
      if (language !== undefined) {
        otherLanguages.set(language, (otherLanguages.get(language) ?? 0) + 1);
      }
    } else if (
      (languages !== undefined && !languages.includes(match.language)) ||
      (scope === 'paths' && !inTestMatch(file.relativeFilePath))
    ) {
      summary.filesOutOfScope += 1;
    } else {
      candidates.push({ file, ...match });
    }
  }
  if (otherLanguages.size > 0) {
    log.add({
      code: 'UNSUPPORTED_LANGUAGE',
      severity: 'info',
      message: `Found ${[...otherLanguages].map(([language, count]) => `${String(count)} ${language}`).join(', ')} file(s) that no active discovery adapter handles (active: ${adapters.map((adapter) => adapter.name).join(', ') || 'none'}).`,
    });
  }

  // Files other adapters' imports may read: inside the scan root or the project base directory.
  const allowedRoots = [scan.realRoot ?? rootPath, await fs.realpath(baseDir).catch(() => baseDir)];
  const fileCache = new Map<string, Promise<{ filePath: string; source: string } | undefined>>();
  const readFile = (
    filePath: string,
  ): Promise<{ filePath: string; source: string } | undefined> => {
    const absolute = path.resolve(filePath);
    let cached = fileCache.get(absolute);
    if (cached === undefined) {
      cached = (async () => {
        const real = await fs.realpath(absolute).catch(() => undefined);
        if (real === undefined || !allowedRoots.some((root) => isInside(root, real))) {
          return undefined;
        }
        const read = await readSourceFile(real);
        return read.ok ? { filePath: absolute, source: read.source } : undefined;
      })();
      fileCache.set(absolute, cached);
    }
    return cached;
  };
  const caches = new Map(adapters.map((adapter) => [adapter, new Map<string, unknown>()]));

  const perFile = await mapLimit(candidates, READ_CONCURRENCY, async (candidate) => {
    const { file, adapter, language } = candidate;
    const cached = await fileCache.get(file.filePath);
    const read =
      cached !== undefined ? { ok: true as const, ...cached } : await readSourceFile(file.filePath);
    if (!read.ok) {
      return { candidate, read } as const;
    }
    const context: FileDiscoveryContext = {
      readFile,
      cache: caches.get(adapter) ?? new Map<string, unknown>(),
    };
    const output = await adapter
      .discoverFile(
        {
          filePath: file.filePath,
          relativeFilePath: file.relativeFilePath,
          language,
          source: read.source,
        },
        context,
      )
      .catch((error: unknown): FileDiscoveryOutput => ({
        status: 'parse-error',
        suites: [],
        tests: [],
        diagnostics: [
          {
            code: 'ADAPTER_ERROR',
            severity: 'warning',
            message: `Discovery adapter failed on this file: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
      }));
    return { candidate, output } as const;
  });

  const testCases: TestCase[] = [];
  const suites: TestSuite[] = [];
  for (const entry of perFile) {
    const { file, adapter, language } = entry.candidate;
    if ('read' in entry) {
      summary.filesSkipped += 1;
      const read = entry.read;
      log.add({
        code:
          read.reason === 'too-large'
            ? 'FILE_TOO_LARGE'
            : read.reason === 'binary'
              ? 'BINARY_FILE'
              : 'FILE_READ_ERROR',
        severity: read.reason === 'binary' ? 'info' : 'warning',
        message:
          read.reason === 'too-large'
            ? `File is larger than the 2 MiB discovery limit (${read.detail}) and was not inspected.`
            : read.reason === 'binary'
              ? 'File looks binary and was not inspected.'
              : `File could not be read (${read.detail}).`,
        relativeFilePath: file.relativeFilePath,
        adapterId: adapter.id,
      });
      continue;
    }
    const { output } = entry;
    summary.filesInspected += 1;
    if (output.status === 'parsed') {
      summary.filesParsed += 1;
    } else if (output.status === 'parse-error') {
      summary.filesWithParseErrors += 1;
    }
    for (const diagnostic of output.diagnostics) {
      log.add({
        ...diagnostic,
        relativeFilePath: file.relativeFilePath,
        ...(diagnostic.location !== undefined
          ? { location: { filePath: file.relativeFilePath, ...diagnostic.location } }
          : {}),
        adapterId: adapter.id,
      });
    }
    if (output.status !== 'parsed' || (output.tests.length === 0 && output.suites.length === 0)) {
      continue;
    }
    const entities = buildFileEntities(file, adapter, language, output, startedAt, log);
    if (entities.testCases.length > 0) {
      summary.filesWithTests += 1;
    }
    testCases.push(...entities.testCases);
    suites.push(...entities.suites);
  }
  summary.testsDiscovered = testCases.length;
  summary.suitesDiscovered = suites.length;

  const run: DiscoveryRun = {
    rootDir: displayRoot(rootPath, baseDir),
    scope,
    adapters: adapters.map((adapter) => ({
      id: adapter.id,
      name: adapter.name,
      framework: adapter.framework,
      languages: [...adapter.languages],
    })),
    startedAt,
    durationMs: Date.now() - startedMs,
    summary,
    diagnostics: log.kept,
    omittedDiagnostics: log.omitted,
  };
  return { ...run, rootPath, testCases, suites };
}
