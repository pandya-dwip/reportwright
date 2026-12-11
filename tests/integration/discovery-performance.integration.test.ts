import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { discoverTests } from '../../src/index.js';
import { createTempProject, removeTempProject } from '../helpers/temp-project.js';

const SPEC_FILES = 400;
const TESTS_PER_SPEC = 12;
const OTHER_FILES = 3000;
const DEPTH = 25;
const PYTHON_MODULES = 200;
const PYTHON_TESTS_PER_MODULE = 10;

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
  // pytest modules (a class with marked, parametrized methods) and plain Python helpers.
  for (let index = 0; index < PYTHON_MODULES; index += 1) {
    const methods = Array.from(
      { length: PYTHON_TESTS_PER_MODULE },
      (_, test) =>
        `    @pytest.mark.slow\n    @pytest.mark.parametrize("n", [1, 2])\n    def test_case_${String(test)}(self, n):\n        assert n > 0\n`,
    ).join('\n');
    files[`py/pkg_${String(index % 10)}/test_module_${String(index)}.py`] =
      `import pytest\n\n\nclass TestArea${String(index)}:\n${methods}`;
    files[`py/pkg_${String(index % 10)}/helper_${String(index)}.py`] =
      `def helper():\n    return ${String(index)}\n`;
  }
  for (let index = 0; index < 300; index += 1) {
    files[`.venv/Lib/site-packages/lib_${String(index)}/test_lib.py`] =
      'def test_vendored():\n    pass\n';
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
    // A second run shows discovery itself; the first also pays for reading freshly written files.
    const warmStarted = performance.now();
    await discoverTests({ baseDir: root });
    const warm = performance.now() - warmStarted;
    const heapMb = process.memoryUsage().heapUsed / 1024 / 1024;
    console.info(
      `discovery: ${String(result.summary.filesScanned)} files scanned, ` +
        `${String(result.summary.filesParsed)} parsed, ${String(result.summary.testsDiscovered)} tests ` +
        `in ${elapsed.toFixed(0)} ms first run, ${warm.toFixed(0)} ms second run (heap ${heapMb.toFixed(0)} MB)`,
    );

    const expectedTests =
      (SPEC_FILES + 1) * TESTS_PER_SPEC + 4000 + PYTHON_MODULES * PYTHON_TESTS_PER_MODULE;
    expect(result.summary.testsDiscovered).toBe(expectedTests);
    expect(result.testCases).toHaveLength(expectedTests);
    expect(result.summary.filesScanned).toBe(SPEC_FILES + OTHER_FILES + 3 + PYTHON_MODULES * 2);
    expect(result.summary.directoriesExcluded).toBe(2); // node_modules and .venv, never entered
    expect(result.diagnostics.map((item) => item.code)).toContain('FILE_TOO_LARGE');
    expect(new Set(result.testCases.map((testCase) => testCase.id)).size).toBe(expectedTests);
    // Generous bound for slow CI machines; typical runs are a few seconds.
    expect(elapsed).toBeLessThan(60_000);
  }, 120_000);
});
