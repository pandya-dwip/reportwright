import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runCli } from '../../src/cli/main.js';
import type { CliIo } from '../../src/cli/preview.js';
import { generateReport, type Attachment } from '../../src/index.js';
import { REPORT_CONTENT_SECURITY_POLICY } from '../../src/generator/template.js';
import { type PreviewServer, startPreviewServer } from '../../src/preview/server.js';
import { buildDataset } from '../fixtures/report-dataset.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/eL9g0QAAAABJRU5ErkJggg==',
  'base64',
);

let base: string;
let reportDir: string;
let server: PreviewServer;

interface Reply {
  readonly status: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: Buffer;
}

/** Sends the path exactly as given (no client-side normalization, unlike fetch). */
function request(
  port: number,
  rawPath: string,
  method = 'GET',
  host = '127.0.0.1',
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, path: rawPath, method }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

const get = (rawPath: string, method = 'GET'): Promise<Reply> =>
  request(server.port, rawPath, method);

/** Resolves when nothing listens on `port` any more (connection refused). */
function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => {
      resolve(false);
    });
    probe.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
      probe.close(() => {
        resolve(true);
      });
    });
  });
}

async function freePort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as net.AddressInfo;
  await new Promise<void>((resolve) =>
    probe.close(() => {
      resolve();
    }),
  );
  return port;
}

beforeAll(async () => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-preview-'));
  const sources = path.join(base, 'project', 'test-results');
  fs.mkdirSync(sources, { recursive: true });
  fs.writeFileSync(path.join(sources, 'shot.png'), PNG);
  fs.writeFileSync(path.join(sources, 'page.html'), '<script>alert(1)</script>');
  fs.writeFileSync(path.join(base, 'project', 'secret.txt'), 'outside the report');
  const attachments: Attachment[] = [
    {
      id: 'shot',
      name: 'screenshot',
      type: 'screenshot',
      contentType: 'image/png',
      filePath: path.join(sources, 'shot.png'),
    },
    {
      id: 'page',
      name: 'page',
      type: 'custom',
      contentType: 'text/html',
      filePath: path.join(sources, 'page.html'),
    },
  ];
  const result = await generateReport(buildDataset({ tests: 2, attachments }), {
    baseDir: path.join(base, 'project'),
  });
  reportDir = result.outputDir;
  // A link inside the report that points outside it (directory junction works without
  // privileges on Windows and is an ordinary symlink elsewhere).
  fs.symlinkSync(
    path.join(base, 'project'),
    path.join(reportDir, 'attachments', 'escape'),
    'junction',
  );
  server = await startPreviewServer({ root: reportDir, host: '127.0.0.1', port: 0 });
});

afterAll(async () => {
  await server.close();
  fs.rmSync(base, { recursive: true, force: true });
});

describe('preview server: serving the report', () => {
  it('serves index.html at / with the report CSP', async () => {
    const reply = await get('/');
    expect(reply.status).toBe(200);
    expect(reply.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(reply.headers['content-security-policy']).toBe(REPORT_CONTENT_SECURITY_POLICY);
    expect(reply.headers['x-content-type-options']).toBe('nosniff');
    expect(reply.body.toString()).toBe(fs.readFileSync(path.join(reportDir, 'index.html'), 'utf8'));
    expect((await get('/index.html')).body.equals(reply.body)).toBe(true);
  });

  it('ignores the query string (the hash never reaches the server), so refresh works', async () => {
    expect((await get('/?refresh=1')).status).toBe(200);
    expect((await get('/index.html?x#/tests')).status).toBe(200);
  });

  it.each([
    ['/assets/js/report.js', 'text/javascript; charset=utf-8'],
    ['/assets/css/report.css', 'text/css; charset=utf-8'],
    ['/data/report.json', 'application/json; charset=utf-8'],
    ['/attachments/screenshot.png', 'image/png'],
    ['/attachments/page.html.txt', 'text/plain; charset=utf-8'],
  ])('serves %s as %s with a sandboxed CSP', async (file, type) => {
    const reply = await get(file);
    expect(reply.status).toBe(200);
    expect(reply.headers['content-type']).toBe(type);
    expect(reply.headers['content-security-policy']).toMatch(/; sandbox$/);
    expect(reply.body.equals(fs.readFileSync(path.join(reportDir, ...file.split('/'))))).toBe(true);
    expect(Number(reply.headers['content-length'])).toBe(reply.body.length);
  });

  it('answers HEAD with headers and no body', async () => {
    const reply = await get('/assets/js/report.js', 'HEAD');
    expect(reply.status).toBe(200);
    expect(Number(reply.headers['content-length'])).toBeGreaterThan(0);
    expect(reply.body.length).toBe(0);
  });

  it('refuses other methods with 405', async () => {
    const reply = await get('/', 'POST');
    expect(reply.status).toBe(405);
    expect(reply.headers.allow).toBe('GET, HEAD');
  });

  it('returns a plain-text 404 naming the request path, never the folder on disk', async () => {
    const reply = await get('/assets/js/missing.js');
    expect(reply.status).toBe(404);
    expect(reply.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(reply.body.toString()).toContain('/assets/js/missing.js');
    expect(reply.body.toString()).not.toContain(reportDir);
    expect(reply.body.toString()).not.toContain(base);
  });

  it('never lists directories or serves hidden files', async () => {
    for (const dir of ['/assets', '/assets/', '/attachments/', '/data', '//']) {
      expect((await get(dir)).status, dir).toBe(404);
    }
    expect((await get('/.reportwright')).status).toBe(404);
  });
});

describe('preview server: path security', () => {
  const outsideBody = 'outside the report';

  it.each([
    '/../secret.txt',
    '/../../project/secret.txt',
    '/assets/../../secret.txt',
    '/%2e%2e/secret.txt',
    '/%2E%2E%2Fsecret.txt',
    '/assets/%2e%2e%2f%2e%2e%2fsecret.txt',
    '/..%5csecret.txt',
    '/..\\secret.txt',
    '/assets\\..\\..\\secret.txt',
    '/%5c..%5c..%5csecret.txt',
    '/index.html%00.png',
    '/%00',
    '/%',
    '/%E0%A4%A',
    '/assets/%zz',
    '/C:/Windows/win.ini',
    '/index.html::$DATA',
  ])('refuses %s with 400', async (rawPath) => {
    const reply = await get(rawPath);
    expect(reply.status).toBe(400);
    expect(reply.body.toString()).not.toContain(outsideBody);
  });

  it('does not follow a link inside the report to files outside it', async () => {
    const reply = await get('/attachments/escape/secret.txt');
    expect(reply.status).toBe(404);
    expect(reply.body.toString()).not.toContain(outsideBody);
    expect((await get('/attachments/escape/')).status).toBe(404);
  });

  it('does not expose project files next to the report', async () => {
    expect((await get('/secret.txt')).status).toBe(404);
    expect((await get('/test-results/shot.png')).status).toBe(404);
  });
});

describe('preview CLI', () => {
  function cliIo(cwd: string): CliIo & { out: string; err: string; started: Promise<() => void> } {
    let started!: (stop: () => void) => void;
    const io = {
      cwd,
      out: '',
      err: '',
      started: new Promise<() => void>((resolve) => {
        started = resolve;
      }),
      stdout: (text: string) => {
        io.out += text;
      },
      stderr: (text: string) => {
        io.err += text;
      },
      onStop: (stop: () => void) => {
        started(stop);
      },
    };
    return io;
  }

  it('serves ./reportwright-report by default, prints the URL, stops cleanly and frees the port', async () => {
    const port = await freePort();
    const io = cliIo(path.join(base, 'project'));
    const exit = runCli(['preview', '--port', String(port)], io);
    const stop = await io.started;
    expect(io.out).toBe(
      [
        'ReportWright Preview',
        '',
        '  Report: ./reportwright-report',
        `  Local:  http://127.0.0.1:${String(port)}/`,
        '',
        '  Press Ctrl+C to stop.',
        '',
      ].join('\n'),
    );
    expect((await request(port, '/')).status).toBe(200);
    expect(await isFree(port)).toBe(false);
    stop();
    expect(await exit).toBe(0);
    expect(await isFree(port)).toBe(true);
  });

  it('serves a custom directory with --host and --port', async () => {
    const port = await freePort();
    const io = cliIo(base);
    const exit = runCli(
      ['preview', 'project/reportwright-report', '--host', 'localhost', '--port', String(port)],
      io,
    );
    const stop = await io.started;
    expect(io.out).toContain('  Report: project/reportwright-report\n');
    expect(io.out).toContain(`  Local:  http://localhost:${String(port)}/\n`);
    expect(io.out).not.toContain('Warning');
    expect((await request(port, '/data/report.json', 'GET', 'localhost')).status).toBe(200);
    stop();
    expect(await exit).toBe(0);
  });

  it('warns about network exposure on 0.0.0.0', async () => {
    const port = await freePort();
    const io = cliIo(path.join(base, 'project'));
    const exit = runCli(['preview', '--host', '0.0.0.0', '--port', String(port)], io);
    const stop = await io.started;
    expect(io.out).toContain(`  Local:   http://127.0.0.1:${String(port)}/\n`);
    expect(io.out).toContain(
      `  Network: http://0.0.0.0:${String(port)}/ (all network interfaces)\n`,
    );
    expect(io.out).toContain('other devices on your network can open this');
    stop();
    expect(await exit).toBe(0);
  });

  it('exits 1 with a --port hint when the port is taken, leaving the other server alone', async () => {
    const occupant = net.createServer((socket) => socket.end('occupant'));
    await new Promise<void>((resolve) => occupant.listen(0, '127.0.0.1', resolve));
    const { port } = occupant.address() as net.AddressInfo;
    try {
      const io = cliIo(path.join(base, 'project'));
      expect(await runCli(['preview', '--port', String(port)], io)).toBe(1);
      expect(io.err).toContain(`Port ${String(port)} is already in use on 127.0.0.1.`);
      expect(io.err).toContain('--port');
      expect(io.out).toBe('');
      expect(occupant.listening).toBe(true);
    } finally {
      await new Promise<void>((resolve) =>
        occupant.close(() => {
          resolve();
        }),
      );
    }
  });

  it('exits 1 for a missing directory, a file, and a folder without index.html', async () => {
    const empty = path.join(base, 'empty');
    fs.mkdirSync(empty, { recursive: true });
    const cases: [string, RegExp][] = [
      ['does-not-exist', /Report directory not found: .*does-not-exist\nGenerate a report first/],
      [path.join('project', 'secret.txt'), /Not a directory/],
      ['empty', /No index\.html in .*empty/],
    ];
    for (const [dir, message] of cases) {
      const io = cliIo(base);
      expect(await runCli(['preview', dir, '--port', String(await freePort())], io), dir).toBe(1);
      expect(io.err).toMatch(message);
      expect(io.out).toBe('');
    }
  });
});
