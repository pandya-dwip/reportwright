import { REPORTWRIGHT_VERSION } from '../core/version.js';
import { type CliIo, runPreview, UsageError } from './preview.js';

export type { CliIo } from './preview.js';

const HELP = `Usage: reportwright <command> [options]

Commands:
  preview [report-dir]   Serve a generated report on http://127.0.0.1:41783/

Options:
  -h, --help             Show help (also: reportwright <command> --help)
  -v, --version          Show the version
`;

export const processIo: CliIo = {
  cwd: process.cwd(),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  onStop: (stop) => {
    // `once`: a second Ctrl+C falls back to Node's default and ends the process at once.
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  },
};

/** Runs the `reportwright` command line and resolves with the process exit code. */
export async function runCli(argv: readonly string[], io: CliIo = processIo): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case 'preview':
        return await runPreview(rest, io);
      case undefined:
      case '-h':
      case '--help':
      case 'help':
        io.stdout(HELP);
        return command === undefined ? 2 : 0;
      case '-v':
      case '--version':
        io.stdout(`${REPORTWRIGHT_VERSION}\n`);
        return 0;
      default:
        throw new UsageError(`Unknown command "${command}".`);
    }
  } catch (error) {
    if (error instanceof UsageError) {
      const helpCommand =
        command === 'preview' ? 'reportwright preview --help' : 'reportwright --help';
      io.stderr(`Error: ${error.message}\nRun "${helpCommand}" for usage.\n`);
      return 2;
    }
    throw error;
  }
}
