import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { discoverTests } from '../../../src/index.js';
import { globToRegExp } from '../../../src/discovery/glob.js';
import { scanDirectory } from '../../../src/discovery/scanner.js';
import { createTempProject, removeTempProject } from '../../helpers/temp-project.js';

const SPEC = (title: string): string =>
  `import { test } from '@playwright/test';\ntest('${title}', async () => {});\n`;
const roots: string[] = [];

function project(files: Record<string, string | Uint8Array>): string {
  const root = createTempProject(files);
  roots.push(root);
  return root;
}

/** Creates a directory link; uses junctions on Windows, which need no extra privileges. */
function linkDirectory(target: string, link: string): void {
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
}

afterEach(() => {
  vi.restoreAllMocks();
  roots.splice(0).forEach(removeTempProject);
});

describe('glob matching', () => {
  it('supports the glob subset used by ReportWright configuration', () => {
    const nodeModules = globToRegExp('**/node_modules/**');
    expect(nodeModules.test('node_modules')).toBe(true);
    expect(nodeModules.test('packages/a/node_modules')).toBe(true);
    expect(nodeModules.test('packages/a/node_modules/x/y.ts')).toBe(true);
    expect(nodeModules.test('src/my_node_modules/x.ts')).toBe(false);

    const specs = globToRegExp('**/*.spec.{ts,js,mts,mjs,cts,cjs}');
    expect(specs.test('login.spec.ts')).toBe(true);
    expect(specs.test('a/b/login.spec.cjs')).toBe(true);
    expect(specs.test('a/b/login.spec.tsx')).toBe(false);
    expect(specs.test('a/login.test.ts')).toBe(false);

    expect(globToRegExp('e2e/flaky/**').test('e2e/flaky/a.spec.ts')).toBe(true);
    expect(globToRegExp('e2e/flaky/**').test('x/e2e/flaky/a.spec.ts')).toBe(false);
    expect(globToRegExp('src/**/fixtures/*.ts').test('src/fixtures/a.ts')).toBe(true);
    expect(globToRegExp('src/**/fixtures/*.ts').test('src/a/b/fixtures/a.ts')).toBe(true);
    expect(globToRegExp('file?.[jt]s').test('file1.ts')).toBe(true);
    expect(globToRegExp('file?.[jt]s').test('file1.cs')).toBe(false);
  });
});

describe('recursive file scanner', () => {
  it('scans nested directories, applies default and configured exclusions, and counts files', async () => {
    const root = project({
      'tests/a.spec.ts': SPEC('a'),
      'tests/deep/er/still/b.spec.ts': SPEC('b'),
      'tests/flaky/c.spec.ts': SPEC('c'),
      'tests/README.md': '# docs',
      'node_modules/pkg/d.spec.ts': SPEC('d'),
      'dist/e.spec.js': SPEC('e'),
      'build/f.spec.js': SPEC('f'),
      'coverage/g.spec.js': SPEC('g'),
      '.next/h.spec.js': SPEC('h'),
      'vendor/i.spec.js': SPEC('i'),
      'playwright-report/j.spec.js': SPEC('j'),
      'reportwright-report/k.spec.js': SPEC('k'),
      'old-report/.reportwright': '',
      'old-report/l.spec.js': SPEC('l'),
      'tests/m.generated.spec.ts': SPEC('m'),
    });
    const result = await discoverTests({
      baseDir: root,
      discovery: { exclude: ['tests/flaky/**', '**/*.generated.spec.ts'] },
    });
    expect(result.testCases.map((testCase) => testCase.relativeFilePath)).toEqual([
      'tests/a.spec.ts',
      'tests/deep/er/still/b.spec.ts',
    ]);
    expect(result.summary).toMatchObject({
      filesScanned: 3,
      filesExcluded: 1,
      directoriesExcluded: 10,
      filesUnsupported: 1,
      filesInspected: 2,
      filesWithTests: 2,
    });
    expect(result.rootDir).toBe('.');
    expect(result.rootPath).toBe(path.resolve(root));
  });

  it('does not exclude a configured root just because an ancestor has an excluded name', async () => {
    const root = project({ 'build/tests/a.spec.ts': SPEC('inside build') });
    const result = await discoverTests({ baseDir: root, discovery: { rootDir: 'build/tests' } });
    expect(result.testCases.map((testCase) => testCase.relativeFilePath)).toEqual(['a.spec.ts']);
    expect(result.rootDir).toBe('build/tests');
  });

  it('reports a missing or non-directory root without throwing', async () => {
    const root = project({ 'file.txt': 'x' });
    const missing = await discoverTests({ baseDir: root, discovery: { rootDir: 'nope' } });
    expect(missing.testCases).toEqual([]);
    expect(missing.diagnostics).toEqual([
      expect.objectContaining({ code: 'ROOT_NOT_FOUND', severity: 'error' }),
    ]);
    const notDir = await discoverTests({ baseDir: root, discovery: { rootDir: 'file.txt' } });
    expect(notDir.diagnostics[0]?.code).toBe('ROOT_NOT_A_DIRECTORY');
  });

  it('records unreadable directories and keeps scanning', async () => {
    const root = project({ 'ok/a.spec.ts': SPEC('a'), 'locked/b.spec.ts': SPEC('b') });
    const readdir = fsPromises.readdir.bind(fsPromises);
    vi.spyOn(fsPromises, 'readdir').mockImplementation(((dir: string, options: unknown) => {
      if (path.basename(dir) === 'locked') {
        return Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' }));
      }
      return readdir(dir, options as { withFileTypes: true });
    }) as typeof fsPromises.readdir);
    const result = await discoverTests({ baseDir: root });
    expect(result.testCases.map((testCase) => testCase.title)).toEqual(['a']);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'DIRECTORY_READ_ERROR',
        severity: 'warning',
        relativeFilePath: 'locked',
      }),
    ]);
  });

  it('never follows symbolic links, so escapes, cycles, and duplicates are impossible', async () => {
    const outside = project({ 'secret.spec.ts': SPEC('outside root') });
    const root = project({ 'tests/a.spec.ts': SPEC('a') });
    linkDirectory(outside, path.join(root, 'tests', 'escape'));
    linkDirectory(path.join(root, 'tests'), path.join(root, 'tests', 'loop'));
    linkDirectory(path.join(root, 'tests'), path.join(root, 'alias'));

    const result = await discoverTests({ baseDir: root });
    expect(result.testCases.map((testCase) => testCase.relativeFilePath)).toEqual([
      'tests/a.spec.ts',
    ]);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'SYMLINK_OUTSIDE_ROOT', relativeFilePath: 'tests/escape' }),
    ]);
    expect(result.summary.filesSkipped).toBe(3);
  });

  it('skips the report output directory even when it has a custom name', async () => {
    const root = project({ 'tests/a.spec.ts': SPEC('a'), 'out/report/x.spec.js': SPEC('x') });
    const scan = await scanDirectory({
      rootDir: root,
      isExcluded: () => false,
      excludedDirs: [path.join(root, 'out', 'report')],
    });
    expect(scan.files.map((file) => file.relativeFilePath)).toEqual(['tests/a.spec.ts']);
    const result = await discoverTests({ baseDir: root, outputDir: 'out/report' });
    expect(result.testCases).toHaveLength(1);
  });

  it('skips the output directory when it is named through another path to the same folder', async () => {
    // The walk uses real paths. The GitHub Windows runner's TEMP is an 8.3 short name
    // (C:\Users\RUNNER~1, real path C:\Users\runneradmin); macOS's /var links to /private/var.
    // A directory link reproduces that mismatch on every platform.
    const root = project({
      'tests/a.spec.ts': SPEC('a'),
      'out/report/x.spec.js': SPEC('x'),
      'reportwright-report/k.spec.js': SPEC('k'),
    });
    const alias = path.join(project({}), 'alias');
    linkDirectory(root, alias);

    for (const [rootDir, outputBase] of [
      [root, alias],
      [alias, root],
      [alias, alias],
    ] as const) {
      const scan = await scanDirectory({
        rootDir,
        isExcluded: () => false,
        excludedDirs: [path.join(outputBase, 'out', 'report')],
      });
      expect(scan.files.map((file) => file.relativeFilePath).sort()).toEqual([
        'reportwright-report/k.spec.js',
        'tests/a.spec.ts',
      ]);
    }
    // discoverTests resolves outputDir (custom or the default reportwright-report) against baseDir.
    const custom = await discoverTests({ baseDir: alias, outputDir: 'out/report' });
    expect(custom.testCases.map((testCase) => testCase.title).sort()).toEqual(['a', 'k']);
    const byDefault = await discoverTests({ baseDir: alias });
    expect(byDefault.testCases.map((testCase) => testCase.title).sort()).toEqual(['a', 'x']);
  });

  it.runIf(process.platform === 'win32')(
    'skips the output directory given with other separators or drive-letter case on Windows',
    async () => {
      const root = project({ 'tests/a.spec.ts': SPEC('a'), 'out/report/x.spec.js': SPEC('x') });
      const flip = (p: string): string =>
        p.replace(/^[a-z]:/i, (drive) =>
          drive === drive.toUpperCase() ? drive.toLowerCase() : drive.toUpperCase(),
        );
      for (const excluded of [
        flip(path.join(root, 'out', 'report')),
        path.join(root, 'out', 'report').replaceAll('\\', '/'),
        `${root}/out\\report`,
        path.join(root, 'OUT', 'Report'),
      ]) {
        const scan = await scanDirectory({
          rootDir: flip(root),
          isExcluded: () => false,
          excludedDirs: [excluded],
        });
        expect(
          scan.files.map((file) => file.relativeFilePath),
          excluded,
        ).toEqual(['tests/a.spec.ts']);
      }
    },
  );

  it('restricts the paths scope to testMatch and honours languages and frameworks', async () => {
    const root = project({
      'a.spec.ts': SPEC('spec ts'),
      'b.spec.js': SPEC('spec js'),
      'helpers/checks.ts': SPEC('non-conventional file'),
      'tests/test_api.py': 'def test_api(): pass',
      'tests/helpers.py': 'def test_helper(): pass',
      'spec/login_spec.rb': 'it "logs in" do; end',
    });
    const workspace = await discoverTests({ baseDir: root });
    expect(workspace.testCases.map((testCase) => testCase.title).sort()).toEqual([
      'non-conventional file',
      'spec js',
      'spec ts',
      'test_api',
    ]);
    // helpers.py is claimed by the pytest adapter but is not a test module, so it is not parsed.
    expect(workspace.diagnostics).toEqual([
      expect.objectContaining({ code: 'UNSUPPORTED_LANGUAGE', severity: 'info' }),
    ]);
    expect(workspace.diagnostics[0]?.message).toContain('1 Ruby');
    expect(workspace.summary.filesUnsupported).toBe(1);

    const paths = await discoverTests({ baseDir: root, discovery: { scope: 'paths' } });
    expect(paths.testCases.map((testCase) => testCase.title).sort()).toEqual([
      'spec js',
      'spec ts',
      'test_api',
    ]);
    expect(paths.summary.filesOutOfScope).toBe(2); // helpers/checks.ts, tests/helpers.py

    const tsOnly = await discoverTests({ baseDir: root, discovery: { languages: ['typescript'] } });
    expect(tsOnly.testCases.map((testCase) => testCase.title).sort()).toEqual([
      'non-conventional file',
      'spec ts',
    ]);

    const pytestOnly = await discoverTests({
      baseDir: root,
      discovery: { frameworks: ['pytest'] },
    });
    expect(pytestOnly.adapters.map((adapter) => adapter.id)).toEqual(['pytest']);
    expect(pytestOnly.testCases.map((testCase) => testCase.title)).toEqual(['test_api']);

    const noAdapter = await discoverTests({ baseDir: root, discovery: { frameworks: ['rspec'] } });
    expect(noAdapter.adapters).toEqual([]);
    expect(noAdapter.testCases).toEqual([]);
  });

  it('skips binary and oversized files with diagnostics', async () => {
    const root = project({
      'video.ts': new Uint8Array([0x47, 0x00, 0x11, 0x10, 0x00]), // MPEG transport stream
      'huge.spec.ts': `import { test } from '@playwright/test';\n${'// x\n'.repeat(600_000)}`,
      'ok.spec.ts': SPEC('ok'),
    });
    const result = await discoverTests({ baseDir: root });
    expect(result.testCases.map((testCase) => testCase.title)).toEqual(['ok']);
    expect(result.diagnostics.map((diagnostic) => diagnostic.code).sort()).toEqual([
      'BINARY_FILE',
      'FILE_TOO_LARGE',
    ]);
    expect(result.summary).toMatchObject({ filesSkipped: 2, filesInspected: 1 });
  });

  it('caps repetitive diagnostics per code', async () => {
    const files: Record<string, string> = {};
    for (let index = 0; index < 60; index += 1) {
      files[`broken-${String(index).padStart(2, '0')}.spec.ts`] = 'test(';
    }
    files['broken-00.spec.ts'] = `import { test } from '@playwright/test';\ntest(`;
    const result = await discoverTests({ baseDir: project(files) });
    expect(result.diagnostics.filter((d) => d.code === 'PARSE_ERROR')).toHaveLength(50);
    expect(result.omittedDiagnostics).toBe(10);
    expect(result.summary.filesWithParseErrors).toBe(60);
  });
});
