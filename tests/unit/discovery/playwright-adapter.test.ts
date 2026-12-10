import { afterEach, describe, expect, it } from 'vitest';

import { discoverTests, type DiscoveryResult } from '../../../src/index.js';
import { createTempProject, removeTempProject } from '../../helpers/temp-project.js';

const roots: string[] = [];

async function discover(files: Record<string, string>): Promise<DiscoveryResult> {
  const root = createTempProject(files);
  roots.push(root);
  return discoverTests({ baseDir: root });
}

function titles(result: DiscoveryResult): string[] {
  return result.testCases.map((testCase) => testCase.fullTitle);
}

function codes(result: DiscoveryResult): string[] {
  return result.diagnostics.map((diagnostic) => diagnostic.code);
}

afterEach(() => {
  roots.splice(0).forEach(removeTempProject);
});

describe('Playwright discovery adapter: declarations', () => {
  it('discovers tests and nested describe hierarchies', async () => {
    const result = await discover({
      'auth.spec.ts': `import { test, expect } from '@playwright/test';

test('top level', async ({ page }) => {
  await expect(page).toHaveTitle('x');
});

test.describe('Authentication', () => {
  test.describe('Login', () => {
    test('valid credentials', async () => {});
  });
  test('logout', async () => {});
});
`,
    });
    expect(titles(result)).toEqual([
      'top level',
      'Authentication > Login > valid credentials',
      'Authentication > logout',
    ]);
    const valid = result.testCases[1];
    expect(valid?.suiteHierarchy).toEqual(['Authentication', 'Login']);
    expect(valid?.title).toBe('valid credentials');
    expect(valid?.relativeFilePath).toBe('auth.spec.ts');
    expect(valid?.language).toBe('typescript');
    expect(valid?.framework).toBe('playwright');
    expect(valid?.sourceLocation).toEqual({ filePath: 'auth.spec.ts', line: 9, column: 5 });
    expect(valid?.discovery).toMatchObject({ discoverySource: 'static', adapterId: 'playwright' });

    // File suite > Authentication > Login, with tests attached to their immediate suite.
    const byTitle = new Map(result.suites.map((suite) => [suite.title, suite]));
    const file = byTitle.get('auth.spec.ts');
    const auth = byTitle.get('Authentication');
    const login = byTitle.get('Login');
    expect(file?.parentSuiteId).toBeUndefined();
    expect(auth?.parentSuiteId).toBe(file?.id);
    expect(login?.parentSuiteId).toBe(auth?.id);
    expect(file?.childSuiteIds).toEqual([auth?.id]);
    expect(login?.testCaseIds).toEqual([valid?.id]);
    expect(valid?.suiteId).toBe(login?.id);
    expect(result.summary).toMatchObject({
      filesInspected: 1,
      filesParsed: 1,
      filesWithTests: 1,
      testsDiscovered: 3,
      suitesDiscovered: 3,
    });
  });

  it('recognizes every Playwright declaration variant and records modifiers', async () => {
    const result = await discover({
      'variants.spec.ts': `import { test } from '@playwright/test';
test.only('focused test', async () => {});
test.skip('skipped test', async () => {});
test.fixme('unfinished test', async () => {});
test.fail('expected failure', async () => {});
test.fail.only('focused expected failure', async () => {});
test.skip('skipped with details', { tag: '@slow' }, async () => {});
test('parameterized case', async () => {}).slow();
test.describe.only('focused suite', () => { test('a', async () => {}); });
test.describe.skip('skipped suite', () => { test('b', async () => {}); });
test.describe.fixme('fixme suite', () => { test('c', async () => {}); });
test.describe.serial('serial suite', () => { test('d', async () => {}); });
test.describe.parallel.only('parallel focused', () => { test('e', async () => {}); });
test.describe(() => { test('in anonymous group', async () => {}); });
test.describe('', () => { test('in empty-title group', async () => {}); });
`,
    });
    const modifiers = Object.fromEntries(
      result.testCases.map((testCase) => [
        testCase.fullTitle,
        (testCase.discovery?.metadata?.modifiers as string[] | undefined) ?? [],
      ]),
    );
    expect(modifiers).toEqual({
      'focused test': ['only'],
      'skipped test': ['skip'],
      'unfinished test': ['fixme'],
      'expected failure': ['fail'],
      'focused expected failure': ['fail', 'only'],
      'skipped with details': ['skip'],
      'parameterized case': [],
      'focused suite > a': ['only'],
      'skipped suite > b': ['skip'],
      'fixme suite > c': ['fixme'],
      'serial suite > d': ['serial'],
      'parallel focused > e': ['parallel', 'only'],
      // Untitled groups add no title level, matching Playwright's title path.
      'in anonymous group': [],
      'in empty-title group': [],
    });
    expect(codes(result)).toEqual([]);
  });

  it('does not treat modifier calls, hooks, or steps as declarations', async () => {
    const result = await discover({
      'modifiers.spec.ts': `import { test } from '@playwright/test';
test.describe('Suite', () => {
  test.skip(({ browserName }) => browserName === 'webkit', 'not supported');
  test.fixme(process.env.CI === 'true', 'flaky in CI');
  test.slow();
  test.describe.configure({ mode: 'serial' });
  test.use({ locale: 'de-DE' });
  test.beforeEach(async () => { test('not a test', async () => {}); });
  test('real', async () => {
    test.skip(true, 'inside body');
    await test.step('a step', async () => {});
  });
});
`,
    });
    expect(titles(result)).toEqual(['Suite > real']);
    expect(codes(result)).toEqual([]);
  });

  it('extracts tags from titles, describe titles, and tag details like Playwright', async () => {
    const result = await discover({
      'tags.spec.ts': `import { test } from '@playwright/test';
test.describe('Checkout @regression', { tag: ['@payments'] }, () => {
  test('pays by card @smoke', { tag: '@critical' }, async () => {});
  test('plain', async () => {});
});
`,
    });
    expect(result.testCases.map((testCase) => testCase.tags)).toEqual([
      ['@regression', '@payments', '@smoke', '@critical'],
      ['@regression', '@payments'],
    ]);
  });

  it('accepts literal titles built from template literals and concatenation', async () => {
    const result = await discover({
      'literal.spec.ts': `import { test } from '@playwright/test';
test(\`template title\`, async () => {});
test('joined ' + 'title', async () => {});
test('typed' as string, async () => {});
test('constant' as const, async () => {});
`,
    });
    expect(titles(result)).toEqual(['template title', 'joined title', 'typed', 'constant']);
  });
});

describe('Playwright discovery adapter: imports and fixtures', () => {
  it('follows aliases, default, namespace, and CommonJS imports', async () => {
    const result = await discover({
      'alias.spec.ts': `import { test as pwTest } from '@playwright/test';
pwTest('aliased', async () => {});
pwTest.describe('Aliased suite', () => { pwTest('inside', async () => {}); });`,
      'default.spec.ts': `import test from '@playwright/test';
test('default import', async () => {});`,
      'namespace.spec.ts': `import * as pw from '@playwright/test';
pw.test('namespace', async () => {});
pw.test.describe('NS suite', () => { pw.test('ns inside', async () => {}); });`,
      'require.spec.js': `const { test: base, expect } = require('@playwright/test');
base('required', async () => {});`,
      'require-ns.spec.cjs': `const pw = require('@playwright/test');
pw.test('required namespace', async () => {});`,
      'ct.spec.tsx': `import { test } from '@playwright/experimental-ct-react';
test('component', async ({ mount }) => { await mount(<button>Hi</button>); });`,
    });
    expect(titles(result).sort()).toEqual(
      [
        'Aliased suite > inside',
        'NS suite > ns inside',
        'aliased',
        'component',
        'default import',
        'namespace',
        'required',
        'required namespace',
      ].sort(),
    );
  });

  it('resolves custom fixtures built with test.extend, re-exports, and mergeTests', async () => {
    const result = await discover({
      'fixtures/base.ts': `import { test as base } from '@playwright/test';
export const test = base.extend<{ user: string }>({ user: async ({}, use) => { await use('me'); } });
export { expect } from '@playwright/test';`,
      'fixtures/index.ts': `export * from './base';`,
      'fixtures/merged.ts': `import { mergeTests } from '@playwright/test';
import { test as a } from './base';
import { test as b } from './extra.js';
export const test = mergeTests(a, b);`,
      'fixtures/extra.ts': `import { test as base } from '@playwright/test';
export const test = base.extend({});`,
      'fixtures/cjs.cjs': `const { test } = require('@playwright/test');
module.exports = { test: test.extend({}) };`,
      'tests/a.spec.ts': `import { test, expect } from '../fixtures';
test('uses index re-export', async ({ user }) => { expect(user).toBe('me'); });`,
      'tests/b.spec.ts': `import { test } from '../fixtures/merged';
test.describe('Merged', () => { test('uses mergeTests', async () => {}); });`,
      'tests/c.spec.ts': `import { test } from '../fixtures/extra.js';
const local = test.extend({});
local('uses ts-esm import and local extend', async () => {});`,
      'tests/d.spec.js': `const { test } = require('../fixtures/cjs.cjs');
test('uses commonjs fixtures', async () => {});`,
    });
    expect(titles(result).sort()).toEqual([
      'Merged > uses mergeTests',
      'uses commonjs fixtures',
      'uses index re-export',
      'uses ts-esm import and local extend',
    ]);
    expect(codes(result)).toEqual([]);
  });

  it('ignores functions named test that are not Playwright', async () => {
    const result = await discover({
      'vitest.test.ts': `import { test } from 'vitest';
test('vitest test', () => {});`,
      'global.test.js': `test('jest global', () => {});`,
      'node.test.mjs': `import { test } from 'node:test';
test('node test', () => {});`,
      'jest.test.ts': `import { test } from '@jest/globals';
test('jest test', () => {});`,
      'local.spec.ts': `import { test as pw } from '@playwright/test';
function test(name: string, fn: () => void) { fn(); }
test('local function', () => {});
pw('real one', async () => {});`,
      'shadow.spec.ts': `import { test } from '@playwright/test';
export function register(test: (name: string, fn: () => void) => void) {
  test('shadowed parameter', () => {});
}`,
      'helpers.ts': `import axios from 'axios';
export const load = () => axios('https://example.test', { method: 'GET' });`,
    });
    expect(titles(result)).toEqual(['real one']);
    expect(codes(result)).toEqual([]);
  });

  it('reports tests whose test import cannot be traced instead of guessing', async () => {
    const result = await discover({
      'aliased-fixture.spec.ts': `import { test } from '@fixtures/base';
test('via path alias', async () => {});
test('another', async () => {});`,
      'missing-fixture.spec.ts': `import { test } from './does-not-exist';
test('missing module', async () => {});`,
    });
    expect(titles(result)).toEqual([]);
    expect(codes(result)).toEqual(['UNRESOLVED_TEST_IMPORT', 'UNRESOLVED_TEST_IMPORT']);
    expect(result.diagnostics[0]).toMatchObject({
      severity: 'warning',
      relativeFilePath: 'aliased-fixture.spec.ts',
      location: { line: 2 },
    });
  });
});

describe('Playwright discovery adapter: dynamic and invalid source', () => {
  it('never invents tests for runtime-dependent declarations', async () => {
    const result = await discover({
      'dynamic.spec.ts': `import { test } from '@playwright/test';
const scenarios = [{ name: 'a' }, { name: 'b' }];
for (const scenario of scenarios) {
  test(\`scenario \${scenario.name}\`, async () => {});
}
scenarios.forEach(({ name }) => { test('forEach ' + name, async () => {}); });
const title = getTestTitle();
test(title, async () => {});
test.describe(title, () => { test('inside dynamic suite', async () => {}); });
function defineTests() { test('in helper', async () => {}); }
test('static one', async () => {});
test('', async () => {});
declare function getTestTitle(): string;
`,
    });
    expect(titles(result)).toEqual(['static one']);
    expect(codes(result)).toEqual([
      'DYNAMIC_DECLARATION',
      'DYNAMIC_DECLARATION',
      'DYNAMIC_TEST_TITLE',
      'DYNAMIC_SUITE_TITLE',
      'DYNAMIC_DECLARATION',
      'INVALID_TEST_TITLE',
    ]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.location?.line)).toEqual([
      4, 6, 8, 9, 10, 12,
    ]);
  });

  it('reports malformed files and keeps scanning the others', async () => {
    const result = await discover({
      'a-broken.spec.ts': `import { test } from '@playwright/test';
test('unterminated', async () => {
`,
      'b-good.spec.ts': `import { test } from '@playwright/test';
test('still discovered', async () => {});`,
    });
    expect(titles(result)).toEqual(['still discovered']);
    expect(result.summary).toMatchObject({
      filesInspected: 2,
      filesParsed: 1,
      filesWithParseErrors: 1,
      filesWithTests: 1,
    });
    expect(result.diagnostics[0]).toMatchObject({
      code: 'PARSE_ERROR',
      relativeFilePath: 'a-broken.spec.ts',
      location: { line: 3 },
    });
  });

  it('flags duplicate declarations and keeps both with distinct IDs', async () => {
    const result = await discover({
      'dupe.spec.ts': `import { test } from '@playwright/test';
test('same', async () => {});
test('same', async () => {});`,
    });
    expect(result.testCases).toHaveLength(2);
    expect(new Set(result.testCases.map((testCase) => testCase.id)).size).toBe(2);
    expect(codes(result)).toEqual(['DUPLICATE_TEST_DEFINITION']);
  });

  it('parses every supported extension and skips declaration files', async () => {
    const body = (name: string) =>
      `import { test } from '@playwright/test';\ntest('${name}', async () => {});\n`;
    const result = await discover({
      'e/a.spec.js': body('js'),
      'e/b.spec.jsx': body('jsx'),
      'e/c.spec.mjs': body('mjs'),
      'e/d.spec.cjs': body('cjs'),
      'e/e.spec.ts': body('ts'),
      'e/f.spec.tsx': body('tsx'),
      'e/g.spec.mts': body('mts'),
      'e/h.spec.cts': body('cts'),
      'e/types.d.ts': 'declare const x: number;',
    });
    expect(titles(result)).toEqual(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts']);
    expect(result.testCases.map((testCase) => testCase.language)).toEqual([
      'javascript',
      'javascript',
      'javascript',
      'javascript',
      'typescript',
      'typescript',
      'typescript',
      'typescript',
    ]);
    expect(result.summary.filesUnsupported).toBe(1);
  });
});
