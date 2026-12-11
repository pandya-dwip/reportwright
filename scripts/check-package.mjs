// Packs ReportWright, installs the tarball into a throwaway project, and checks that ESM, CJS,
// and TypeScript (nodenext, node16 CJS, bundler) consumers all work.
// Usage: npm run build && npm run check:package
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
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

  write('package.json', JSON.stringify({ name: 'consumer', private: true, type: 'module' }));
  npm(['install', tarball, '--no-audit', '--no-fund', '--ignore-scripts'], work);

  write(
    'esm.mjs',
    `import ReportWright, { generateReport, importPytestResults, discoverTests, DEFAULT_EXCLUDES } from 'reportwright';
if (typeof ReportWright !== 'function' || typeof generateReport !== 'function' || typeof importPytestResults !== 'function' || typeof discoverTests !== 'function' || !Array.isArray(DEFAULT_EXCLUDES)) throw new Error('ESM exports missing');
const { dataset } = await importPytestResults({ junitXml: '<testsuite timestamp="2026-01-01T00:00:00"><testcase classname="tests.test_a" name="test_x"/></testsuite>', rootDir: process.cwd(), discovery: { enabled: false } });
if (dataset.results.length !== 1) throw new Error('pytest import failed');
`,
  );
  write(
    'cjs.cjs',
    `const rw = require('reportwright');
if (typeof rw.generateReport !== 'function' || typeof rw.default !== 'function' || typeof rw.createPlaywrightReporter !== 'function') throw new Error('CJS exports missing');
`,
  );
  const tsSource = `import ReportWright, { generateReport, importPytestResults, resolveConfig, type ReportDataset, type ReportWrightUserConfig, type GenerateReportResult } from 'reportwright';
const config: ReportWrightUserConfig = { title: 'Consumer', outputDir: 'out' };
export const resolved = resolveConfig(config);
export const imported = importPytestResults({ junitXmlPath: 'junit.xml', rootDir: '.' });
export async function build(dataset: ReportDataset): Promise<GenerateReportResult> { return generateReport(dataset, config); }
export const Reporter: typeof ReportWright = ReportWright;
`;
  write('ts-nodenext/index.ts', tsSource);
  write('ts-bundler/index.ts', tsSource);
  write('ts-cjs/index.cts', tsSource);
  const tscCheck = (label, skipLibCheck, module, resolution, file) =>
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

  run('ESM import', process.execPath, ['esm.mjs']);
  run('CJS require', process.execPath, ['cjs.cjs']);
  // The `reportwright` command, through the bin link npm created (a .cmd shim on Windows).
  const binVersion = npm(['exec', '--no', '--', 'reportwright', '--version'], work).trim();
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (binVersion !== version) {
    throw new Error(`reportwright --version printed "${binVersion}", expected "${version}"`);
  }
  const help = npm(['exec', '--no', '--', 'reportwright', 'preview', '--help'], work);
  if (!help.includes('Usage: reportwright preview')) {
    throw new Error('reportwright preview --help did not print usage');
  }
  console.log('ok  reportwright bin (--version, preview --help)');
  // pytest-only users: no Playwright installed. The declarations reference Playwright's
  // reporter types, so this works with skipLibCheck (the tsc --init default) only.
  tscCheck(
    'TypeScript without Playwright (skipLibCheck)',
    true,
    'nodenext',
    'nodenext',
    'ts-nodenext/index.ts',
  );

  const playwrightVersion = JSON.parse(
    fs.readFileSync(path.join(root, 'node_modules', '@playwright', 'test', 'package.json'), 'utf8'),
  ).version;
  const typesNodeVersion = JSON.parse(
    fs.readFileSync(path.join(root, 'node_modules', '@types', 'node', 'package.json'), 'utf8'),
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
  tscCheck('TypeScript nodenext (ESM)', false, 'nodenext', 'nodenext', 'ts-nodenext/index.ts');
  tscCheck('TypeScript node16 (CJS .cts)', false, 'node16', 'node16', 'ts-cjs/index.cts');
  tscCheck('TypeScript bundler', false, 'esnext', 'bundler', 'ts-bundler/index.ts');
  console.log('all package checks passed');
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
