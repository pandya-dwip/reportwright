import { isIP } from 'node:net';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { PreviewError, startPreviewServer } from '../preview/server.js';

export const DEFAULT_PREVIEW_DIR = 'reportwright-report';
export const DEFAULT_PREVIEW_HOST = '127.0.0.1';
export const DEFAULT_PREVIEW_PORT = 41783;

export interface CliIo {
  readonly cwd: string;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** Called once the server is listening; must call `stop` when the user asks to stop. */
  readonly onStop: (stop: () => void) => void;
}

/** A mistake in the command line: printed with a pointer to `--help`, exit code 2. */
export class UsageError extends Error {
  override readonly name = 'UsageError';
}

export const PREVIEW_HELP = `Usage: reportwright preview [report-dir] [options]

Serves an already generated ReportWright report on a local web server.
It never runs tests and never changes the report.

Arguments:
  report-dir        Report folder (default: ./${DEFAULT_PREVIEW_DIR})

Options:
  --port <number>   Port to listen on, 1-65535 (default: ${String(DEFAULT_PREVIEW_PORT)})
  --host <host>     Address to listen on (default: ${DEFAULT_PREVIEW_HOST}).
                    0.0.0.0 makes the report reachable from your network.
  -h, --help        Show this help

Examples:
  reportwright preview
  reportwright preview ./my-report --port 41800
`;

export interface PreviewArgs {
  readonly help: boolean;
  readonly dir: string;
  readonly host: string;
  readonly port: number;
}

const HOSTNAME =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

export function parsePort(value: string): number {
  const port = /^\d{1,5}$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new UsageError(`Invalid port "${value}": use a whole number from 1 to 65535.`);
  }
  return port;
}

export function parseHost(value: string): string {
  if (isIP(value) === 0 && !HOSTNAME.test(value)) {
    throw new UsageError(
      `Invalid host "${value}": use an IP address such as 127.0.0.1 or 0.0.0.0, or a host name.`,
    );
  }
  return value;
}

export function parsePreviewArgs(args: readonly string[]): PreviewArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      tokens: true,
      options: {
        port: { type: 'string', short: 'p' },
        host: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const seen = new Set<string>();
  for (const token of parsed.tokens) {
    if (token.kind === 'option') {
      if (seen.has(token.name)) {
        throw new UsageError(`Option --${token.name} was given more than once.`);
      }
      seen.add(token.name);
    }
  }
  if (parsed.positionals.length > 1) {
    throw new UsageError(
      `Expected one report directory, got ${String(parsed.positionals.length)}: ${parsed.positionals.join(', ')}`,
    );
  }
  const { port, host, help } = parsed.values;
  return {
    help: help === true,
    dir: parsed.positionals[0] ?? `./${DEFAULT_PREVIEW_DIR}`,
    host: host === undefined ? DEFAULT_PREVIEW_HOST : parseHost(host),
    port: port === undefined ? DEFAULT_PREVIEW_PORT : parsePort(port),
  };
}

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '::1' || /^127\.\d+\.\d+\.\d+$/.test(host);
}

function urlFor(host: string, port: number): string {
  return `http://${isIP(host) === 6 ? `[${host}]` : host}:${String(port)}/`;
}

/** Runs `reportwright preview`; resolves with the exit code once the server has stopped. */
export async function runPreview(args: readonly string[], io: CliIo): Promise<number> {
  const options = parsePreviewArgs(args);
  if (options.help) {
    io.stdout(PREVIEW_HELP);
    return 0;
  }
  let server;
  try {
    server = await startPreviewServer({
      root: path.resolve(io.cwd, options.dir),
      host: options.host,
      port: options.port,
    });
  } catch (error) {
    if (error instanceof PreviewError) {
      io.stderr(`Error: ${error.message}\n`);
      return 1;
    }
    throw error;
  }

  const wildcard = options.host === '0.0.0.0' || options.host === '::';
  const lines = ['ReportWright Preview', '', `  Report: ${options.dir}`];
  if (wildcard) {
    const local = options.host === '::' ? '::1' : '127.0.0.1';
    lines.push(
      `  Local:   ${urlFor(local, server.port)}`,
      `  Network: ${urlFor(options.host, server.port)} (all network interfaces)`,
    );
  } else {
    lines.push(`  Local:  ${urlFor(options.host, server.port)}`);
  }
  if (!isLoopback(options.host)) {
    lines.push(
      '',
      `  Warning: listening on ${options.host}, so other devices on your network can open this`,
      '  report. It can contain test names, source paths, logs and attachments. There is no',
      '  authentication: use this only on networks you trust.',
    );
  }
  lines.push('', '  Press Ctrl+C to stop.', '');
  io.stdout(lines.join('\n'));

  await new Promise<void>((resolve) => {
    io.onStop(resolve);
  });
  io.stdout('\nStopping ReportWright Preview...\n');
  await server.close();
  return 0;
}
