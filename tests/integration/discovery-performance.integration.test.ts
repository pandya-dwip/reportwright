import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { discoverTests } from '../../src/index.js';
import { createTempProject, removeTempProject } from '../helpers/temp-project.js';

const SPEC_FILES = 400;
const TESTS_PER_SPEC = 12;
const OTHER_FILES = 3000;
const DEPTH = 25;

function spec(index: number): string {
  const tests = Array.from(
    { length: TESTS_PER_SPEC },
    (_, test) => `    test('case ${String(test)} of spec ${String(index)}', async ({ page }) => {
      await page.goto('/item/${String(test)}');
    });`,
  ).join('\n');
  return `import { test } from '@playwright/test';\n\ntest.describe('Area ${String(index)}', () => {\n  test.describe('Nested', () => {\n${tests}\n  });\n});\n`;
}

function syntheticProject(): Record<string, string> {
  const files: Record<string, string> = {};
  for (let index = 0; index < SPEC_FILES; index += 1) {
    files[`tests/area-${String(index % 20)}/feature-${String(index)}.spec.ts`] = spec(index);
  }
  for (let index = 0; index < OTHER_FILES; index += 1) {
    files[`src/module-${String(index % 50)}/file-${String(index)}.ts`] =
      `export const value${String(index)} = ${String(index)};\nexport function test${String(index)}() { return value${String(index)}; }\n`;
  }
  const deep = Array.from({ length: DEPTH }, (_, level) => `level-${String(level)}`).join('/');
  files[`tests/${deep}/deep.spec.ts`] = spec(-1);
  // ~1.6 MB parsable spec, plus a file above the 2 MiB read limit.
  files['tests/large/generated.spec.ts'] =
    `import { test } from '@playwright/test';\n` +
    Array.from(
      { length: 4000 },
      (_, test) =>
        `test('generated ${String(test)}', async () => { const data = '${'x'.repeat(350)}'; });`,
    ).join('\n');
  files['tests/large/too-large.spec.ts'] = `// ${'y'.repeat(3 * 1024 * 1024)}\n`;
  for (let index = 0; index < 500; index += 1) {
    files[`node_modules/pkg-${String(index)}/index.spec.js`] = spec(index);
  }
  return files;
}

let root: string;

describe('static discovery on a large synthetic project', () => {
  beforeAll(() => {
    root = createTempProject(syntheticProject());
  }, 120_000);

  afterAll(() => {
    removeTempProject(root);
  });

  it('scans thousands of files within a reasonable time', async () => {
    const started = performance.now();
    const result = await discoverTests({ baseDir: root });
    const elapsed = performance.now() - started;
    const heapMb = process.memoryUsage().heapUsed / 1024 / 1024;
    console.info(
      `discovery: ${String(result.summary.filesScanned)} files scanned, ` +
        `${String(result.summary.filesParsed)} parsed, ${String(result.summary.testsDiscovered)} tests ` +
        `in ${elapsed.toFixed(0)} ms (heap ${heapMb.toFixed(0)} MB)`,
    );

    const expectedTests = (SPEC_FILES + 1) * TESTS_PER_SPEC + 4000;
    expect(result.summary.testsDiscovered).toBe(expectedTests);
    expect(result.testCases).toHaveLength(expectedTests);
    expect(result.summary.filesScanned).toBe(SPEC_FILES + OTHER_FILES + 3);
    expect(result.summary.directoriesExcluded).toBe(1); // node_modules, never entered
    expect(result.diagnostics.map((item) => item.code)).toContain('FILE_TOO_LARGE');
    expect(new Set(result.testCases.map((testCase) => testCase.id)).size).toBe(expectedTests);
    // Generous bound for slow CI machines; typical runs are a few seconds.
    expect(elapsed).toBeLessThan(60_000);
  }, 120_000);
});
