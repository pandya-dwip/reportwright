import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  generateReport,
  parseReportDocument,
  ReportGenerationError,
  ReportValidationError,
  type Attachment,
  type ReportDataset,
  type ReportDocument,
} from '../../src/index.js';
import { buildDataset, withResult } from '../fixtures/report-dataset.js';
import { REPO_ROOT } from '../helpers/sample-playwright-project.js';

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-gen-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function readDocument(outputDir: string): ReportDocument {
  return parseReportDocument(fs.readFileSync(path.join(outputDir, 'data', 'report.json'), 'utf8'));
}

/** Extracts and parses the JSON embedded in index.html the same way the browser does. */
function readEmbedded(outputDir: string): ReportDocument {
  const html = fs.readFileSync(path.join(outputDir, 'index.html'), 'utf8');
  const match = /<script id="reportwright-data" type="application\/json">([\s\S]*?)<\/script>/.exec(
    html,
  );
  if (match?.[1] === undefined) {
    throw new Error('embedded data not found');
  }
  return JSON.parse(match[1]) as ReportDocument;
}

function attachment(id: string, overrides: Partial<Attachment>): Attachment {
  return { id, name: id, type: 'custom', contentType: 'application/octet-stream', ...overrides };
}

describe('generateReport', () => {
  it('writes a complete, self-contained report directory', async () => {
    const base = tempDir();
    const dataset = Object.freeze(buildDataset());
    const snapshot = JSON.stringify(dataset);

    const result = await generateReport(dataset, {
      baseDir: base,
      outputDir: 'report',
      theme: 'dark',
    });

    const outputDir = path.join(base, 'report');
    expect(result.outputDir).toBe(outputDir);
    for (const file of [
      'index.html',
      'data/report.json',
      'assets/css/report.css',
      'assets/js/report.js',
      'README.txt',
      '.reportwright',
    ]) {
      expect(fs.existsSync(path.join(outputDir, file)), file).toBe(true);
    }
    expect(JSON.stringify(dataset)).toBe(snapshot);

    const html = fs.readFileSync(result.indexHtmlPath, 'utf8');
    expect(html).toContain('<title>Cart Suite</title>');
    expect(html).toContain('href="assets/css/report.css"');
    expect(html).toContain('src="assets/js/report.js"');
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain("connect-src 'none'");
    // No remote resources anywhere in the generated page or its assets.
    const css = fs.readFileSync(path.join(outputDir, 'assets/css/report.css'), 'utf8');
    expect(`${html}\n${css}`).not.toMatch(/https?:\/\//);
    expect(css).not.toMatch(/@import|url\(/);

    const document = readDocument(outputDir);
    expect(readEmbedded(outputDir)).toEqual(document);
    expect(document.dataset.testCases).toHaveLength(3);
    expect(document.dataset.results).toHaveLength(6);
    expect(document.summary.results.flaky).toBe(2);
    expect(document.failureGroups).toHaveLength(1);
    expect(document.settings).toEqual({
      title: 'Cart Suite',
      theme: 'dark',
      includePassedTests: true,
    });
  });

  it('rejects invalid datasets with a ReportValidationError and writes nothing', async () => {
    const base = tempDir();
    const dataset = withResult(buildDataset(), 0, (result) => ({ ...result, testCaseId: 'ghost' }));
    await expect(generateReport(dataset, { baseDir: base })).rejects.toBeInstanceOf(
      ReportValidationError,
    );
    expect(fs.existsSync(path.join(base, 'reportwright-report'))).toBe(false);
  });

  it('embeds malicious titles and messages without letting them break out of the data block', async () => {
    const base = tempDir();
    const payload = '</script><script>window.__pwned=1</script><!--';
    const dataset = buildDataset({ tests: 1, projects: ['p'] });
    const hostile: ReportDataset = {
      ...dataset,
      metadata: { ...dataset.metadata, reportTitle: `Title ${payload}` },
      testCases: dataset.testCases.map((testCase) => ({ ...testCase, title: payload })),
      globalErrors: [
        { error: { message: payload, stack: payload }, timestamp: dataset.metadata.generatedAt },
      ],
    };
    await generateReport(hostile, { baseDir: base });
    const outputDir = path.join(base, 'reportwright-report');
    const html = fs.readFileSync(path.join(outputDir, 'index.html'), 'utf8');

    expect(html.match(/<script/g)).toHaveLength(2);
    expect(html).not.toContain('window.__pwned=1</script>');
    expect(html).toContain('<title>Title &lt;/script&gt;&lt;script&gt;');
    expect(readEmbedded(outputDir).dataset.testCases[0]?.title).toBe(payload);
  });

  it('handles reports with zero tests', async () => {
    const base = tempDir();
    const dataset = buildDataset({ tests: 0 });
    const result = await generateReport(dataset, { baseDir: base });
    expect(result.summary.overallStatus).toBe('empty');
    expect(readDocument(result.outputDir).dataset.results).toEqual([]);
  });

  it('copies, writes, or explains every attachment without failing the report', async () => {
    const base = tempDir();
    const sources = path.join(base, 'test-results');
    fs.mkdirSync(path.join(sources, 'a'), { recursive: true });
    fs.mkdirSync(path.join(sources, 'b'), { recursive: true });
    const png = path.join(sources, 'a', 'screenshot.png');
    const png2 = path.join(sources, 'b', 'screenshot.png');
    fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(png2, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]));
    fs.writeFileSync(path.join(sources, 'video.webm'), 'webm');
    fs.writeFileSync(path.join(sources, 'trace.zip'), 'zip');
    fs.writeFileSync(path.join(sources, 'big.log'), 'x'.repeat(5000));
    fs.writeFileSync(path.join(sources, 'page.html'), '<script>alert(1)</script>');

    const attachments: Attachment[] = [
      attachment('shot', {
        name: 'screenshot',
        type: 'screenshot',
        contentType: 'image/png',
        filePath: png,
        relativePath: 'test-results/a/screenshot.png',
      }),
      attachment('shot-2', {
        name: 'screenshot',
        type: 'screenshot',
        contentType: 'image/png',
        filePath: png2,
      }),
      attachment('shot-dup', {
        name: 'screenshot again',
        type: 'screenshot',
        contentType: 'image/png',
        filePath: png,
      }),
      attachment('video', {
        type: 'video',
        contentType: 'video/webm',
        filePath: path.join(sources, 'video.webm'),
      }),
      attachment('trace', {
        type: 'trace',
        contentType: 'application/zip',
        filePath: path.join(sources, 'trace.zip'),
      }),
      attachment('missing', {
        type: 'screenshot',
        contentType: 'image/png',
        filePath: path.join(sources, 'nope.png'),
      }),
      attachment('too-big', {
        type: 'log',
        contentType: 'text/plain',
        filePath: path.join(sources, 'big.log'),
      }),
      attachment('traversal', {
        name: '../../../etc/passwd',
        type: 'text',
        contentType: 'text/plain',
      }),
      attachment('meta-only', { type: 'json', contentType: 'application/json' }),
      attachment('directory', { filePath: sources }),
      attachment('html', {
        name: 'page',
        type: 'custom',
        contentType: 'text/html',
        filePath: path.join(sources, 'page.html'),
      }),
      attachment('relative', {
        name: 'relative',
        type: 'video',
        contentType: 'video/webm',
        filePath: 'test-results/video.webm',
      }),
      attachment('shot', { name: 'duplicate id', type: 'text', contentType: 'text/plain' }),
    ];
    const dataset = buildDataset({ tests: 1, projects: ['p'], attachments });
    const bodies = new Map<string, Uint8Array>([
      ['traversal', Buffer.from('root:x:0:0')],
      ['meta-only-ignored', Buffer.from('unused')],
    ]);

    const result = await generateReport(dataset, {
      baseDir: base,
      attachments: { maxFileSizeBytes: 1000 },
      attachmentBodies: bodies,
    });
    const document = readDocument(result.outputDir);
    const assets = document.assets;
    const attachmentsDir = path.join(result.outputDir, 'attachments');
    const exists = (href: string | undefined): boolean =>
      href !== undefined && fs.existsSync(path.join(result.outputDir, decodeURIComponent(href)));

    expect(assets.shot).toMatchObject({ status: 'available', href: 'attachments/screenshot.png' });
    expect(assets['shot-2']).toMatchObject({
      status: 'available',
      href: 'attachments/screenshot-2.png',
    });
    // Same source file referenced twice is copied once.
    expect(assets['shot-dup']?.href).toBe('attachments/screenshot.png');
    expect(assets.video).toMatchObject({ status: 'available', href: 'attachments/video.webm' });
    expect(assets.trace).toMatchObject({ status: 'available', href: 'attachments/trace.zip' });
    expect(assets.relative?.status).toBe('available');
    expect(assets.missing?.status).toBe('missing');
    expect(assets['too-big']?.status).toBe('too-large');
    expect(assets['meta-only']?.status).toBe('metadata-only');
    expect(assets.directory?.status).toBe('failed');
    // Path-like names are flattened into the attachments folder.
    expect(assets.traversal).toMatchObject({
      status: 'available',
      href: 'attachments/etc-passwd.txt',
      previewText: 'root:x:0:0',
    });
    // Active content is stored as text so it cannot run when opened.
    expect(assets.html?.href).toBe('attachments/page.html.txt');
    expect(assets.html?.previewText).toBe('<script>alert(1)</script>');
    // Duplicate attachment ids get a unique report id.
    expect(assets['shot~2']?.status).toBe('metadata-only');

    for (const info of Object.values(assets)) {
      if (info.href !== undefined) {
        expect(exists(info.href), info.href).toBe(true);
        const resolved = path.resolve(result.outputDir, decodeURIComponent(info.href));
        expect(resolved.startsWith(attachmentsDir + path.sep)).toBe(true);
      }
    }
    expect(fs.readdirSync(attachmentsDir).sort()).toEqual(
      [
        'etc-passwd.txt',
        'page.html.txt',
        'screenshot-2.png',
        'screenshot.png',
        'trace.zip',
        'video.webm',
      ].sort(),
    );

    const reportAttachments = document.dataset.results[0]?.attempts[0]?.attachments ?? [];
    expect(reportAttachments.find((item) => item.id === 'shot')).toMatchObject({
      relativePath: 'attachments/screenshot.png',
      filePath: png,
      metadata: { sourceRelativePath: 'test-results/a/screenshot.png' },
    });
    expect(reportAttachments.find((item) => item.id === 'missing')?.relativePath).toBeUndefined();

    const warningCodes = result.warnings.map((warning) => warning.code);
    expect(warningCodes).toEqual(
      expect.arrayContaining([
        'ATTACHMENT_FILE_MISSING',
        'ATTACHMENT_TOO_LARGE',
        'ATTACHMENT_NOT_A_FILE',
        'DUPLICATE_ATTACHMENT_ID',
      ]),
    );
    expect(document.warnings).toEqual(result.warnings);
    expect(result.summary.attachments).toEqual({ total: 13, available: 8 });
  });

  it('marks attachments metadata-only when attachment processing is disabled', async () => {
    const base = tempDir();
    const file = path.join(base, 'shot.png');
    fs.writeFileSync(file, 'png');
    const dataset = buildDataset({
      tests: 1,
      projects: ['p'],
      attachments: [
        attachment('a', { type: 'screenshot', contentType: 'image/png', filePath: file }),
      ],
    });
    const result = await generateReport(dataset, {
      baseDir: base,
      attachments: { enabled: false },
    });
    expect(readDocument(result.outputDir).assets.a?.status).toBe('metadata-only');
    expect(fs.existsSync(path.join(result.outputDir, 'attachments'))).toBe(false);
  });

  it('links attachments in place with mode "link" and warns that the report is not portable', async () => {
    const base = tempDir();
    const file = path.join(base, 'results', 'shot.png');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, 'png');
    const dataset = buildDataset({
      tests: 1,
      projects: ['p'],
      attachments: [
        attachment('a', { type: 'screenshot', contentType: 'image/png', filePath: file }),
      ],
    });
    const result = await generateReport(dataset, { baseDir: base, attachments: { mode: 'link' } });
    expect(readDocument(result.outputDir).assets.a).toMatchObject({
      status: 'linked',
      href: '../results/shot.png',
    });
    expect(result.warnings.map((warning) => warning.code)).toContain('ATTACHMENTS_LINKED');
  });

  describe('link mode hrefs', () => {
    /** Generates a link-mode report for one attachment and returns its asset entry and warnings. */
    async function linkReport(baseDir: string, filePath: string) {
      const dataset = buildDataset({
        tests: 1,
        projects: ['p'],
        attachments: [attachment('a', { type: 'screenshot', contentType: 'image/png', filePath })],
      });
      const result = await generateReport(dataset, { baseDir, attachments: { mode: 'link' } });
      return {
        result,
        asset: readDocument(result.outputDir).assets.a,
        codes: result.warnings.map((warning) => warning.code),
      };
    }

    /** The href must be a relative URL that leads from the report folder to the same file. */
    function expectHrefReaches(outputDir: string, href: string | undefined, file: string): void {
      expect(href).toBeDefined();
      expect(href).not.toMatch(/^[a-z][a-z0-9+.-]*:|^\/|\\/i); // no scheme, drive, root or backslash
      const target = path.resolve(outputDir, ...(href ?? '').split('/').map(decodeURIComponent));
      // The native realpath returns the canonical drive-letter case; the JS one keeps the input's.
      expect(fs.realpathSync.native(target)).toBe(fs.realpathSync.native(file));
    }

    function writeFile(file: string): string {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'png');
      return file;
    }

    it('stays relative when the report folder is reached through another name for the same folder', async () => {
      // The GitHub Windows runner's TEMP is an 8.3 short name (C:\Users\RUNNER~1) whose real path
      // is C:\Users\runneradmin; macOS's /var is a link to /private/var. A directory link gives the
      // same situation on every platform: baseDir is an alias, realpath() is not.
      const real = tempDir();
      const alias = path.join(tempDir(), 'alias');
      fs.symlinkSync(real, alias, process.platform === 'win32' ? 'junction' : 'dir');
      const file = writeFile(path.join(alias, 'results', 'shot.png'));

      const { result, asset } = await linkReport(alias, file);
      expect(asset).toMatchObject({ status: 'linked', href: '../results/shot.png' });
      expectHrefReaches(result.outputDir, asset?.href, file);

      // An attachment path given by its real name still produces a link that works.
      const viaReal = await linkReport(alias, path.join(real, 'results', 'shot.png'));
      expect(viaReal.asset?.status).toBe('linked');
      expectHrefReaches(viaReal.result.outputDir, viaReal.asset?.href, file);
    });

    it('percent-encodes spaces and special characters in each path segment', async () => {
      const base = tempDir();
      const file = writeFile(path.join(base, 'results dir', 'shot #1 (ä) 100% & co.png'));
      const { result, asset } = await linkReport(base, file);
      expect(asset).toMatchObject({
        status: 'linked',
        href: '../results%20dir/shot%20%231%20(%C3%A4)%20100%25%20%26%20co.png',
      });
      expectHrefReaches(result.outputDir, asset?.href, file);
    });

    it.runIf(process.platform === 'win32')(
      'ignores drive-letter and separator differences on Windows',
      async () => {
        const base = tempDir();
        const file = writeFile(path.join(base, 'results', 'shot.png'));
        const flip = (p: string): string =>
          p.replace(/^[a-z]:/i, (drive) =>
            drive === drive.toUpperCase() ? drive.toLowerCase() : drive.toUpperCase(),
          );
        const { result, asset } = await linkReport(flip(base), file.replaceAll('\\', '/'));
        expect(asset).toMatchObject({ status: 'linked', href: '../results/shot.png' });
        expectHrefReaches(result.outputDir, asset?.href, file);
      },
    );

    // Needs two volumes: true on Windows when the temp folder and the checkout are on different
    // drives (the GitHub runner: C: and D:), so the attachment is a file of this repository.
    const otherVolume =
      path.parse(os.tmpdir()).root.toLowerCase() !== path.parse(REPO_ROOT).root.toLowerCase();
    it.runIf(otherVolume)(
      'marks a file on another drive as unavailable with a warning instead of a broken link',
      async () => {
        const file = path.join(REPO_ROOT, 'docs', 'images', 'report-overview.png');
        const { asset, codes } = await linkReport(tempDir(), file);
        expect(asset?.status).toBe('failed');
        expect(asset?.href).toBeUndefined();
        expect(asset?.message).toMatch(/different drive/);
        expect(codes).toContain('ATTACHMENT_LINK_UNAVAILABLE');
      },
    );
  });

  it('refuses unsafe output and attachment directories', async () => {
    const base = tempDir();
    const dataset = buildDataset({ tests: 1 });
    await expect(generateReport(dataset, { baseDir: base, outputDir: '.' })).rejects.toBeInstanceOf(
      ReportGenerationError,
    );
    await expect(
      generateReport(dataset, { baseDir: base, outputDir: '..' }),
    ).rejects.toBeInstanceOf(ReportGenerationError);
    await expect(
      generateReport(dataset, { baseDir: base, attachments: { outputDir: '../escape' } }),
    ).rejects.toThrow(/inside the report directory/);
  });

  it('refuses an outputDir that is a symlink to a protected directory', async () => {
    const base = tempDir();
    fs.symlinkSync(base, path.join(base, 'link-to-base'), 'junction');
    const dataset = buildDataset({ tests: 1 });

    await expect(
      generateReport(dataset, {
        baseDir: base,
        outputDir: 'link-to-base',
        report: { cleanOutputDir: false },
      }),
    ).rejects.toThrow(/Refusing to use/);
    expect(fs.existsSync(path.join(base, 'index.html'))).toBe(false);
  });

  it('only cleans directories that ReportWright created', async () => {
    const base = tempDir();
    const foreign = path.join(base, 'my-docs');
    fs.mkdirSync(foreign);
    fs.writeFileSync(path.join(foreign, 'important.txt'), 'keep me');
    const dataset = buildDataset({ tests: 1 });

    await expect(generateReport(dataset, { baseDir: base, outputDir: 'my-docs' })).rejects.toThrow(
      /not created by ReportWright/,
    );
    expect(fs.readFileSync(path.join(foreign, 'important.txt'), 'utf8')).toBe('keep me');

    const first = await generateReport(dataset, { baseDir: base });
    fs.writeFileSync(path.join(first.outputDir, 'stale.txt'), 'old');
    await generateReport(dataset, { baseDir: base });
    expect(fs.existsSync(path.join(first.outputDir, 'stale.txt'))).toBe(false);

    fs.writeFileSync(path.join(first.outputDir, 'kept.txt'), 'keep');
    await generateReport(dataset, { baseDir: base, report: { cleanOutputDir: false } });
    expect(fs.existsSync(path.join(first.outputDir, 'kept.txt'))).toBe(true);
  });

  it('generates a large report (2,000 tests × 3 projects with retries) quickly', async () => {
    const base = tempDir();
    const dataset = buildDataset({ tests: 2000, projects: ['chromium', 'firefox', 'webkit'] });
    const started = performance.now();
    const result = await generateReport(dataset, { baseDir: base });
    const elapsed = performance.now() - started;

    expect(result.summary.results.total).toBe(6000);
    expect(readEmbedded(result.outputDir).dataset.results).toHaveLength(6000);
    const sizeMb = fs.statSync(result.indexHtmlPath).size / 1024 / 1024;
    console.log(`large report: ${elapsed.toFixed(0)} ms, index.html ${sizeMb.toFixed(1)} MB`);
    expect(elapsed).toBeLessThan(15_000);
  }, 30_000);
});
