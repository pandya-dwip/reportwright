import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Creates a temporary directory containing `files` (relative POSIX path → content). */
export function createTempProject(files: Readonly<Record<string, string | Uint8Array>>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-discovery-'));
  writeFiles(root, files);
  return root;
}

export function writeFiles(
  root: string,
  files: Readonly<Record<string, string | Uint8Array>>,
): void {
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(root, ...relative.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

export function removeTempProject(root: string): void {
  fs.rmSync(root, { recursive: true, force: true });
}
