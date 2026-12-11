import { createReadStream, type Stats } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

import { isInside } from '../discovery/scanner.js';
import { REPORT_CONTENT_SECURITY_POLICY } from '../generator/template.js';

/** An expected failure with a message fit for the terminal (missing report, port in use, …). */
export class PreviewError extends Error {
  override readonly name = 'PreviewError';
}

export interface PreviewServerOptions {
  /** Report folder: must contain `index.html`. */
  readonly root: string;
  readonly host: string;
  /** 0 lets the OS pick a free port (used by tests; the CLI requires 1-65535). */
  readonly port: number;
}

export interface PreviewServer {
  /** Real path of the served folder. */
  readonly root: string;
  readonly host: string;
  /** The port actually bound. */
  readonly port: number;
  /** Stops accepting requests, drops open connections and releases the port. */
  close(): Promise<void>;
}

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.ogg': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

export function contentTypeFor(filePath: string): string {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Pages other than the dashboard itself (attachments, data) get a sandboxed policy, so even an
 * HTML or SVG file opened directly can never run script in the preview origin.
 */
const SANDBOXED_POLICY = `${REPORT_CONTENT_SECURITY_POLICY}; sandbox`;

type Resolution =
  | { readonly status: 200; readonly file: string; readonly stats: Stats }
  | { readonly status: 400 | 403 | 404 };

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

function isNotFound(error: unknown): boolean {
  const code = errorCode(error);
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR';
}

/**
 * Maps a request path onto a regular file inside `root` (a real path), or an HTTP status.
 *
 * Every segment is decoded on its own; malformed escapes, null bytes, encoded separators,
 * backslashes, `.`/`..` and hidden (dot) names are refused before touching the disk. The
 * candidate is then resolved with `realpath` and must still lie inside `root`, so symbolic
 * links and junctions cannot reach outside, whatever the platform's separators or case rules.
 */
export async function resolveRequestPath(root: string, urlPath: string): Promise<Resolution> {
  if (!urlPath.startsWith('/') || urlPath.includes('\\')) {
    return { status: 400 };
  }
  const segments: string[] = [];
  for (const raw of urlPath.slice(1).split('/')) {
    let segment: string;
    try {
      segment = decodeURIComponent(raw);
    } catch {
      return { status: 400 };
    }
    // ':' would name a drive or an NTFS alternate data stream on Windows.
    if (/[\0/\\:]/.test(segment) || segment === '..' || segment === '.') {
      return { status: 400 };
    }
    if (segment.startsWith('.')) {
      return { status: 404 };
    }
    segments.push(segment);
  }
  if (segments.length === 1 && segments[0] === '') {
    segments[0] = 'index.html';
  } else if (segments.includes('')) {
    // Only the report root has an index; no other folder is served or listed.
    return { status: 404 };
  }
  const candidate = path.join(root, ...segments);
  if (!isInside(root, candidate)) {
    return { status: 400 };
  }
  try {
    const real = await fs.realpath(candidate);
    if (!isInside(root, real)) {
      return { status: 404 };
    }
    const stats = await fs.stat(real);
    return stats.isFile() ? { status: 200, file: real, stats } : { status: 404 };
  } catch (error) {
    if (isNotFound(error)) {
      return { status: 404 };
    }
    if (errorCode(error) === 'EACCES' || errorCode(error) === 'EPERM') {
      return { status: 403 };
    }
    if (errorCode(error) === 'EINVAL') {
      // A name the file system rejects (for example a reserved device name on Windows).
      return { status: 404 };
    }
    throw error;
  }
}

const STATUS_TEXT: Readonly<Record<number, string>> = {
  400: 'Bad request: the path is malformed or not allowed.',
  403: 'Forbidden: the file cannot be read.',
  404: 'Not found.',
  405: 'Method not allowed: the preview server only answers GET and HEAD.',
  500: 'Internal server error. See the terminal running reportwright preview.',
};

function sendText(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  status: number,
  detail = '',
): void {
  const body = `${String(status)} ${STATUS_TEXT[status] ?? ''}${detail}\n`;
  response.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Content-Security-Policy': SANDBOXED_POLICY,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...(status === 405 ? { Allow: 'GET, HEAD' } : {}),
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

async function handle(
  root: string,
  request: http.IncomingMessage,
  response: http.ServerResponse,
): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendText(request, response, 405);
    return;
  }
  const rawUrl = request.url ?? '/';
  const urlPath = rawUrl.split(/[?#]/, 1)[0] ?? '';
  const resolved = await resolveRequestPath(root, urlPath);
  if (resolved.status !== 200) {
    // The request path is echoed (as plain text) so a missing asset is easy to spot; the
    // folder on disk never is.
    const detail = resolved.status === 404 ? ` No file in this report matches ${urlPath}` : '';
    sendText(request, response, resolved.status, detail);
    return;
  }
  const isDashboard = resolved.file === path.join(root, 'index.html');
  response.writeHead(200, {
    'Content-Type': contentTypeFor(resolved.file),
    'Content-Length': resolved.stats.size,
    'Content-Security-Policy': isDashboard ? REPORT_CONTENT_SECURITY_POLICY : SANDBOXED_POLICY,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-cache',
    'Last-Modified': resolved.stats.mtime.toUTCString(),
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  const stream = createReadStream(resolved.file);
  stream.on('error', (error) => {
    console.error(`reportwright preview: failed to read ${resolved.file}:`, error);
    response.destroy(error);
  });
  stream.pipe(response);
}

/** Checks that `dir` is a readable report folder and returns its real path. */
export async function resolveReportRoot(dir: string): Promise<string> {
  const generateHint = 'Generate a report first, or pass the folder that contains index.html.';
  let root: string;
  try {
    root = await fs.realpath(dir);
  } catch (error) {
    if (isNotFound(error)) {
      throw new PreviewError(`Report directory not found: ${dir}\n${generateHint}`);
    }
    if (errorCode(error) === 'EACCES' || errorCode(error) === 'EPERM') {
      throw new PreviewError(`Permission denied reading report directory: ${dir}`);
    }
    throw error;
  }
  if (!(await fs.stat(root)).isDirectory()) {
    throw new PreviewError(`Not a directory: ${dir}\n${generateHint}`);
  }
  const index = await resolveRequestPath(root, '/');
  if (index.status === 403) {
    throw new PreviewError(`Permission denied reading ${path.join(dir, 'index.html')}`);
  }
  if (index.status !== 200) {
    throw new PreviewError(
      `No index.html in ${dir}; it does not look like a ReportWright report.\n${generateHint}`,
    );
  }
  return root;
}

function listenError(error: NodeJS.ErrnoException, host: string, port: number): Error {
  switch (error.code) {
    case 'EADDRINUSE':
      return new PreviewError(
        `Port ${String(port)} is already in use on ${host}.\n` +
          'Stop the program using it, or choose another port, for example: reportwright preview --port 41800',
      );
    case 'EACCES':
      return new PreviewError(
        `Permission denied to listen on ${host}:${String(port)}. Choose another port with --port.`,
      );
    case 'EADDRNOTAVAIL':
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return new PreviewError(
        `Cannot listen on host ${host}: it is not an address of this machine.`,
      );
    default:
      return error;
  }
}

/** Validates the report folder, then binds the server. Resolves once it is listening. */
export async function startPreviewServer(options: PreviewServerOptions): Promise<PreviewServer> {
  const root = await resolveReportRoot(options.root);
  const server = http.createServer((request, response) => {
    handle(root, request, response).catch((error: unknown) => {
      console.error('reportwright preview: request failed:', error);
      if (response.headersSent) {
        response.destroy();
      } else {
        sendText(request, response, 500);
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      reject(listenError(error, options.host, options.port));
    });
    server.listen({ port: options.port, host: options.host, exclusive: true }, resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : options.port;
  let closing: Promise<void> | undefined;
  return {
    root,
    host: options.host,
    port,
    close: () =>
      (closing ??= new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
        server.closeAllConnections();
      })),
  };
}
