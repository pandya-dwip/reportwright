import { describe, expect, it } from 'vitest';

import { runCli } from '../../../src/cli/main.js';
import { type CliIo, parsePreviewArgs, UsageError } from '../../../src/cli/preview.js';

function io(): CliIo & { out: string; err: string } {
  const captured = {
    cwd: process.cwd(),
    out: '',
    err: '',
    stdout: (text: string) => {
      captured.out += text;
    },
    stderr: (text: string) => {
      captured.err += text;
    },
    onStop: () => {
      throw new Error('the server should not have started');
    },
  };
  return captured;
}

describe('parsePreviewArgs', () => {
  it('defaults to ./reportwright-report on 127.0.0.1:41783', () => {
    expect(parsePreviewArgs([])).toEqual({
      help: false,
      dir: './reportwright-report',
      host: '127.0.0.1',
      port: 41783,
    });
  });

  it('accepts a directory, --port and --host in any order', () => {
    expect(parsePreviewArgs(['--port', '41800', './my-report', '--host=0.0.0.0'])).toEqual({
      help: false,
      dir: './my-report',
      host: '0.0.0.0',
      port: 41800,
    });
    expect(parsePreviewArgs(['-p', '1', '--host', '::1']).port).toBe(1);
    expect(parsePreviewArgs(['--host', 'localhost']).host).toBe('localhost');
    expect(parsePreviewArgs(['--port', '65535']).port).toBe(65535);
  });

  it.each(['0', '65536', '-1', '80.5', 'abc', '', ' 80', '1e3', '0x50', '999999'])(
    'rejects port %j',
    (port) => {
      expect(() => parsePreviewArgs([`--port=${port}`])).toThrow(/Invalid port/);
    },
  );

  it.each(['', ' ', 'http://localhost', 'local host', 'a/b', '-x', 'host:80', '[::1]'])(
    'rejects host %j',
    (host) => {
      expect(() => parsePreviewArgs([`--host=${host}`])).toThrow(UsageError);
    },
  );

  it('reports unknown options, missing values, duplicates and extra directories', () => {
    expect(() => parsePreviewArgs(['--open'])).toThrow(/--open/);
    expect(() => parsePreviewArgs(['--port'])).toThrow(UsageError);
    expect(() => parsePreviewArgs(['--port', '1', '--port', '2'])).toThrow(/more than once/);
    expect(() => parsePreviewArgs(['a', 'b'])).toThrow(/one report directory, got 2/);
  });
});

describe('runCli', () => {
  it('prints help for preview --help and exits 0 without starting a server', async () => {
    const cli = io();
    expect(await runCli(['preview', '--help'], cli)).toBe(0);
    expect(cli.out).toContain('Usage: reportwright preview [report-dir] [options]');
    expect(cli.out).toContain('--port <number>');
  });

  it('prints top-level help and the version', async () => {
    const cli = io();
    expect(await runCli(['--help'], cli)).toBe(0);
    expect(cli.out).toContain('preview [report-dir]');
    expect(await runCli(['--version'], cli)).toBe(0);
    expect(cli.out).toMatch(/\d+\.\d+\.\d+\n$/);
  });

  it('exits 2 with a pointer to --help on usage errors', async () => {
    const cli = io();
    expect(await runCli(['preview', '--port', '99999'], cli)).toBe(2);
    expect(cli.err).toContain('Invalid port "99999"');
    expect(cli.err).toContain('reportwright preview --help');

    const unknown = io();
    expect(await runCli(['preview', '--bogus'], unknown)).toBe(2);
    expect(unknown.err).toContain("Unknown option '--bogus'");

    const command = io();
    expect(await runCli(['serve'], command)).toBe(2);
    expect(command.err).toContain('Unknown command "serve"');
    expect(await runCli([], io())).toBe(2);
  });
});
