import type { Suite as PwSuite, TestCase as PwTestCase } from '@playwright/test/reporter';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { mapPlaywrightTestCase } from '../../../src/adapters/playwright/mapper/test-mapper.js';
import { createStableTestCaseId, discoverTests } from '../../../src/index.js';
import { createTempProject, removeTempProject, writeFiles } from '../../helpers/temp-project.js';

const roots: string[] = [];
afterEach(() => {
  roots.splice(0).forEach(removeTempProject);
});

const SOURCE = `import { test } from '@playwright/test';

test.describe('Authentication', () => {
  test.describe('Login', () => {
    test('valid credentials', async () => {});
  });
});
test('top level', async () => {});
`;

/** Minimal Playwright reporter objects, as the M3 collector receives them. */
function pwTest(file: string, describes: readonly string[], title: string): PwTestCase {
  let parent = { type: 'root', title: '', parent: undefined } as unknown as PwSuite;
  parent = { type: 'project', title: 'chromium', parent } as unknown as PwSuite;
  parent = { type: 'file', title: path.basename(file), parent } as unknown as PwSuite;
  for (const describeTitle of describes) {
    parent = { type: 'describe', title: describeTitle, parent } as unknown as PwSuite;
  }
  return {
    id: 'pw-1',
    title,
    parent,
    location: { file, line: 1, column: 1 },
    tags: [],
    annotations: [],
  } as unknown as PwTestCase;
}

async function discoverIn(files: Record<string, string>, rootDir?: string) {
  const root = createTempProject(files);
  roots.push(root);
  const result = await discoverTests({
    baseDir: root,
    ...(rootDir !== undefined ? { discovery: { rootDir } } : {}),
  });
  return { root, result };
}

describe('stable identity of discovered tests', () => {
  it('matches the ID the Playwright execution collector assigns to the same test', async () => {
    const { root, result } = await discoverIn({ 'e2e/auth/login.spec.ts': SOURCE }, 'e2e');
    const rootDir = path.join(root, 'e2e');
    const file = path.join(rootDir, 'auth', 'login.spec.ts');
    const executed = [
      mapPlaywrightTestCase({
        pwTest: pwTest(file, ['Authentication', 'Login'], 'valid credentials'),
        rootDir,
        discoveredAt: '2026-12-10T00:00:00.000Z',
      }).testCase,
      mapPlaywrightTestCase({
        pwTest: pwTest(file, [], 'top level'),
        rootDir,
        discoveredAt: '2026-12-10T00:00:00.000Z',
      }).testCase,
    ];
    expect(result.testCases.map((testCase) => testCase.id)).toEqual(
      executed.map((testCase) => testCase.id),
    );
    expect(result.testCases.map((testCase) => testCase.fullTitle)).toEqual(
      executed.map((testCase) => testCase.fullTitle),
    );
    expect(result.testCases[0]?.relativeFilePath).toBe('auth/login.spec.ts');
  });

  it('is stable across repeated runs and unaffected by moving a test to another line', async () => {
    const { root, result: first } = await discoverIn({ 'a.spec.ts': SOURCE });
    const second = await discoverTests({ baseDir: root });
    expect(second.testCases.map((testCase) => testCase.id)).toEqual(
      first.testCases.map((testCase) => testCase.id),
    );
    writeFiles(root, { 'a.spec.ts': `// moved\n\n\n${SOURCE}` });
    const moved = await discoverTests({ baseDir: root });
    expect(moved.testCases[0]?.sourceLocation?.line).toBe(
      (first.testCases[0]?.sourceLocation?.line ?? 0) + 3,
    );
    expect(moved.testCases.map((testCase) => testCase.id)).toEqual(
      first.testCases.map((testCase) => testCase.id),
    );
  });

  it('changes with the title, the suite hierarchy, or the file', async () => {
    const { result } = await discoverIn({
      'a.spec.ts': `import { test } from '@playwright/test';
test('same title', async () => {});
test('other title', async () => {});
test.describe('Suite', () => { test('same title', async () => {}); });`,
      'b.spec.ts': `import { test } from '@playwright/test';
test('same title', async () => {});`,
    });
    const ids = result.testCases.map((testCase) => testCase.id);
    expect(new Set(ids).size).toBe(4);
  });

  it('uses the shared canonical identity with OS-independent path separators', async () => {
    const { result } = await discoverIn({ 'nested/dir/a.spec.ts': SOURCE });
    const expected = createStableTestCaseId({
      framework: 'playwright',
      relativeFilePath: 'nested\\dir\\a.spec.ts',
      suiteHierarchy: ['Authentication', 'Login'],
      fullTitle: 'Authentication > Login > valid credentials',
    });
    expect(result.testCases[0]?.id).toBe(expected);
    expect(result.testCases[0]?.relativeFilePath).toBe('nested/dir/a.spec.ts');
  });
});
