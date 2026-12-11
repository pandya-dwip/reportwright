// Packs ReportWright, installs the tarball into a throwaway project, and checks it the way users
// install it:
//   1. pytest / API only (no Playwright installed): root ESM, CJS and strict TypeScript, a real
//      JUnit import -> report, and the `reportwright` CLI serving that report;
//   2. with Playwright: `reportwright/playwright` types, and a real Playwright run that uses the
//      reporter from the installed package.
// Usage: npm run build && npm run check:package
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-consumer-'));
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
// Run through `npm run check:package` so npm_execpath points at npm's JS entry (no shell needed).
const npm = (args, cwd) =>
  process.env.npm_execpath?.endsWith('.js')
    ? execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
      })
    : execFileSync('npm', args, {
        cwd,
        encoding: 'utf8',
        shell: process.platform === 'win32',
        stdio: ['ignore', 'pipe', 'inherit'],
      });
const write = (file, content) => {
  fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
  fs.writeFileSync(path.join(work, file), content);
};
const run = (label, command, args) => {
  execFileSync(command, args, { cwd: work, stdio: 'inherit' });
  console.log(`ok  ${label}`);
};
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const tscCheck = (label, { module, resolution, file, skipLibCheck = false }) =>
  run(label, process.execPath, [
    tsc,
    '--noEmit',
    '--strict',
    '--target',
    'es2022',
    '--lib',
    'esnext,dom',
    '--skipLibCheck',
    String(skipLibCheck),
    '--module',
    module,
    '--moduleResolution',
    resolution,
    file,
  ]);

function get(port, urlPath) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: urlPath }, (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] }));
      })
      .on('error', reject);
  });
}

/** Starts the installed CLI on a free port, checks a few requests, then stops it. */
async function checkPreview(reportDir) {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const pkg = readJson(path.join(work, 'node_modules', 'reportwright', 'package.json'));
  const bin = path.join(work, 'node_modules', 'reportwright', pkg.bin.reportwright);
  const child = spawn(process.execPath, [bin, 'preview', reportDir, '--port', String(port)], {
    cwd: work,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    let output = '';
    await new Promise((resolve, reject) => {
      child.stdout.on('data', (chunk) => {
        output += String(chunk);
        if (output.includes('Press Ctrl+C to stop.')) resolve();
      });
      child.once('exit', (code) => reject(new Error(`preview exited (${code}):\n${output}`)));
    });
    if (!output.includes(`Local:  http://127.0.0.1:${port}/`)) {
      throw new Error(`unexpected preview output:\n${output}`);
    }
    const checks = [
      ['/', 200, 'text/html; charset=utf-8'],
      ['/assets/js/report.js', 200, 'text/javascript; charset=utf-8'],
      ['/data/report.json', 200, 'application/json; charset=utf-8'],
      ['/missing.js', 404],
    ];
    for (const [urlPath, status, type] of checks) {
      const reply = await get(port, urlPath);
      if (reply.status !== status || (type !== undefined && reply.type !== type)) {
        throw new Error(`GET ${urlPath}: ${reply.status} ${reply.type}`);
      }
    }
  } finally {
    child.kill();
  }
}

try {
  const packed = JSON.parse(
    npm(['pack', '--json', '--ignore-scripts', '--pack-destination', work], root),
  );
  const tarball = path.join(work, packed[0].filename);
  console.log(
    `packed ${packed[0].filename}: ${String(packed[0].size)} bytes, ${String(packed[0].entryCount)} files`,
  );
  const files = packed[0].files.map((file) => file.path);
  const unexpected = files.filter(
    (file) => !/^(dist\/|README\.md$|CHANGELOG\.md$|LICENSE$|package\.json$)/.test(file),
  );
  if (unexpected.length > 0) {
    throw new Error(`Unexpected files in the package: ${unexpected.join(', ')}`);
  }
  for (const required of ['dist/index.d.ts', 'dist/playwright.d.ts', 'dist/cli.js']) {
    if (!files.includes(required)) throw new Error(`Missing from the package: ${required}`);
  }

  write('package.json', JSON.stringify({ name: 'consumer', private: true, type: 'module' }));
  npm(['install', tarball, '--no-audit', '--no-fund', '--ignore-scripts'], work);
  const installed = path.join(work, 'node_modules', 'reportwright', 'dist');

  // ---- 1. pytest / API only: Playwright is not installed. ----
  if (fs.existsSync(path.join(work, 'node_modules', '@playwright'))) {
    throw new Error('@playwright was installed with reportwright; the peer must stay optional');
  }
  for (const file of fs.readdirSync(installed).filter((name) => /\.d\.c?ts$/.test(name))) {
    const imports = /from ['"]@playwright\//.test(
      fs.readFileSync(path.join(installed, file), 'utf8'),
    );
    if (imports !== file.startsWith('playwright.')) {
      throw new Error(`${file} ${imports ? 'imports' : 'does not import'} Playwright types`);
    }
  }
  console.log('ok  only playwright.d.ts / playwright.d.cts reference @playwright/test');

  write(
    'esm.mjs',
    `import * as rw from 'reportwright';
import { generateReport, importPytestResults, discoverTests, DEFAULT_EXCLUDES } from 'reportwright';
if (typeof generateReport !== 'function' || typeof importPytestResults !== 'function' || typeof discoverTests !== 'function' || !Array.isArray(DEFAULT_EXCLUDES)) throw new Error('ESM exports missing');
if ('default' in rw || 'createPlaywrightReporter' in rw) throw new Error('root must not export the Playwright reporter');
const junitXml = '<testsuite timestamp="2026-01-01T00:00:00"><testcase classname="tests.test_a" name="test_x"/><testcase classname="tests.test_a" name="test_y"><failure message="boom">trace</failure></testcase></testsuite>';
const { dataset } = await importPytestResults({ junitXml, rootDir: process.cwd(), discovery: { enabled: false } });
if (dataset.results.length !== 2) throw new Error('pytest import failed');
await generateReport(dataset, { baseDir: process.cwd(), outputDir: 'pytest-report' });
`,
  );
  write(
    'cjs.cjs',
    `const rw = require('reportwright');
if (typeof rw.generateReport !== 'function' || typeof rw.importPytestResults !== 'function' || 'default' in rw) throw new Error('CJS root exports wrong');
const pw = require('reportwright/playwright');
if (typeof pw.default !== 'function' || pw.default !== pw.ReportWrightPlaywrightReporter || typeof pw.createPlaywrightReporter !== 'function' || typeof pw.playwrightAdapter !== 'object') throw new Error('CJS reportwright/playwright exports wrong');
`,
  );
  write(
    'esm-playwright.mjs',
    `import Reporter, { ReportWrightPlaywrightReporter, createPlaywrightReporter, playwrightAdapter } from 'reportwright/playwright';
if (Reporter !== ReportWrightPlaywrightReporter || typeof createPlaywrightReporter !== 'function' || playwrightAdapter.id !== 'playwright') throw new Error('ESM reportwright/playwright exports wrong');
`,
  );
  run('ESM root import + pytest JUnit import + generateReport (no Playwright)', process.execPath, [
    'esm.mjs',
  ]);
  run('CJS require of root and reportwright/playwright', process.execPath, ['cjs.cjs']);
  run('ESM import of reportwright/playwright (runtime needs no Playwright)', process.execPath, [
    'esm-playwright.mjs',
  ]);

  // The `reportwright` command, through the bin link npm created (a .cmd shim on Windows).
  const binVersion = npm(['exec', '--no', '--', 'reportwright', '--version'], work).trim();
  const { version } = readJson(path.join(root, 'package.json'));
  if (binVersion !== version) {
    throw new Error(`reportwright --version printed "${binVersion}", expected "${version}"`);
  }
  const help = npm(['exec', '--no', '--', 'reportwright', 'preview', '--help'], work);
  if (!help.includes('Usage: reportwright preview')) {
    throw new Error('reportwright preview --help did not print usage');
  }
  console.log('ok  reportwright bin (--version, preview --help)');
  await checkPreview(path.join(work, 'pytest-report'));
  console.log('ok  reportwright preview serves the generated report from the installed package');

  const rootSource = `import { discoverTests, generateReport, importPytestResults, resolveConfig, type ReportDataset, type ReportWrightUserConfig, type GenerateReportResult } from 'reportwright';
const config: ReportWrightUserConfig = { title: 'Consumer', outputDir: 'out' };
export const resolved = resolveConfig(config);
export const imported = importPytestResults({ junitXmlPath: 'junit.xml', rootDir: '.' });
export const discovered = discoverTests({ baseDir: '.' });
export async function build(dataset: ReportDataset): Promise<GenerateReportResult> { return generateReport(dataset, config); }
`;
  write('ts-root/index.ts', rootSource);
  write('ts-root/index.cts', rootSource);
  write('ts-root-node10/index.ts', rootSource);
  // Full library checking (no skipLibCheck): the root declarations must stand on their own.
  for (const [label, module, resolution, file] of [
    ['nodenext', 'nodenext', 'nodenext', 'ts-root/index.ts'],
    ['node16 CJS .cts', 'node16', 'node16', 'ts-root/index.cts'],
    ['bundler', 'esnext', 'bundler', 'ts-root/index.ts'],
    ['node10', 'commonjs', 'node10', 'ts-root-node10/index.ts'],
  ]) {
    tscCheck(`TypeScript root, ${label}, no Playwright, no skipLibCheck`, {
      module,
      resolution,
      file,
    });
  }

  // ---- 2. Playwright users. ----
  const playwrightVersion = readJson(
    path.join(root, 'node_modules', '@playwright', 'test', 'package.json'),
  ).version;
  const typesNodeVersion = readJson(
    path.join(root, 'node_modules', '@types', 'node', 'package.json'),
  ).version;
  // A Playwright project's usual setup: Playwright's own types need @types/node and the esnext and DOM libs.
  npm(
    [
      'install',
      `@playwright/test@${playwrightVersion}`,
      `@types/node@${typesNodeVersion}`,
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
    ],
    work,
  );
  const playwrightSource = `import ReportWright, { createPlaywrightReporter, playwrightAdapter, ReportWrightPlaywrightReporter, type PlaywrightReporterOptions } from 'reportwright/playwright';
import type { Reporter } from '@playwright/test/reporter';
import { generateReport } from 'reportwright';
const options: PlaywrightReporterOptions = { title: 'Consumer', outputDir: 'out', onComplete: (dataset) => { void dataset.results.length; } };
export const reporter: Reporter = createPlaywrightReporter(options);
export const Default: typeof ReportWrightPlaywrightReporter = ReportWright;
export const adapterId: string = playwrightAdapter.id;
export const generate = generateReport;
`;
  write('ts-pw/index.ts', playwrightSource);
  write('ts-pw/index.cts', playwrightSource);
  write('ts-pw-node10/index.ts', playwrightSource);
  for (const [label, module, resolution, file] of [
    ['nodenext', 'nodenext', 'nodenext', 'ts-pw/index.ts'],
    ['node16 CJS .cts', 'node16', 'node16', 'ts-pw/index.cts'],
    ['bundler', 'esnext', 'bundler', 'ts-pw/index.ts'],
    ['node10 (typesVersions)', 'commonjs', 'node10', 'ts-pw-node10/index.ts'],
  ]) {
    tscCheck(`TypeScript reportwright/playwright, ${label}, no skipLibCheck`, {
      module,
      resolution,
      file,
    });
  }

  // A real Playwright run with the reporter as users configure it. No browser is needed: the
  // test does not use the page fixture.
  write(
    'playwright.config.ts',
    `import { defineConfig } from '@playwright/test';
import type { PlaywrightReporterOptions } from 'reportwright/playwright';
const options: PlaywrightReporterOptions = { title: 'Packed consumer', outputDir: 'pw-report' };
export default defineConfig({ testDir: './e2e', reporter: [['reportwright/playwright', options]] });
`,
  );
  write(
    'e2e/math.spec.ts',
    `import { expect, test } from '@playwright/test';
test('adds numbers', () => { expect(1 + 1).toBe(2); });
`,
  );
  run('Playwright run with reporter: reportwright/playwright', process.execPath, [
    path.join(work, 'node_modules', '@playwright', 'test', 'cli.js'),
    'test',
  ]);
  const pwReport = readJson(path.join(work, 'pw-report', 'data', 'report.json'));
  if (pwReport.dataset.results.length !== 1 || pwReport.dataset.results[0].status !== 'passed') {
    throw new Error('the Playwright report does not contain the passed test');
  }
  console.log('ok  Playwright report written with 1 passed result');
  console.log('all package checks passed');
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
