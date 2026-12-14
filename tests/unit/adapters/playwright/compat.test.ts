import type {
  FullConfig,
  FullProject,
  Suite,
  TestCase,
  TestError,
  TestResult,
  TestStep,
} from '@playwright/test/reporter';
import { describe, expect, it } from 'vitest';

import {
  activeProjects,
  configTags,
  errorCause,
  resultAnnotations,
  stepSubtitle,
  suiteType,
  testTags,
} from '../../../../src/adapters/playwright/compat.js';

/** Removes a member newer than Playwright 1.40, giving the object its shape on 1.40. */
function without<T extends object>(value: T, ...keys: (keyof T)[]): T {
  for (const key of keys) {
    Reflect.deleteProperty(value, key);
  }
  return value;
}

function suite(type: Suite['type'], title: string, parent?: Suite): Suite {
  const created: Suite = {
    type,
    title,
    ...(parent !== undefined ? { parent } : {}),
    suites: [],
    tests: [],
    project: () => undefined,
    allTests: () => [],
    entries: () => [],
    titlePath: () => [...(parent?.titlePath() ?? []), title],
  };
  parent?.suites.push(created);
  return created;
}

/** root > project > file > `describe` titles, each suite without `type` (as on 1.40-1.43). */
function legacyTree(...describes: string[]): Suite {
  let parent = without(suite('root', ''), 'type');
  for (const [type, title] of [
    ['project', 'chromium'],
    ['file', 'a.spec.ts'],
    ...describes.map((title) => ['describe', title] as const),
  ] as const) {
    parent = without(suite(type, title, parent), 'type');
  }
  return parent;
}

function testCase(title: string, parent: Suite, tags: string[]): TestCase {
  return {
    id: 'id',
    title,
    parent,
    location: { file: 'a.spec.ts', line: 1, column: 1 },
    annotations: [{ type: 'issue', description: 'RW-1' }],
    expectedStatus: 'passed',
    repeatEachIndex: 0,
    results: [],
    retries: 0,
    tags,
    timeout: 30_000,
    type: 'test',
    ok: () => true,
    outcome: () => 'expected',
    titlePath: () => [...parent.titlePath(), title],
  };
}

function result(annotations: TestResult['annotations']): TestResult {
  return {
    annotations,
    attachments: [],
    duration: 1,
    errors: [],
    parallelIndex: 0,
    retry: 0,
    startTime: new Date(0),
    status: 'passed',
    stderr: [],
    stdout: [],
    steps: [],
    workerIndex: 0,
  };
}

function config(projects: FullProject[], filteredProjects: FullProject[]): FullConfig {
  return {
    projects,
    filteredProjects,
    reporter: [],
    webServer: null,
    argv: [],
    failOnFlakyTests: false,
    forbidOnly: false,
    fullyParallel: false,
    globalSetup: null,
    globalTeardown: null,
    globalTimeout: 0,
    grep: /.*/,
    grepInvert: null,
    maxFailures: 0,
    metadata: {},
    preserveOutput: 'always',
    quiet: false,
    reportSlowTests: null,
    rootDir: '/repo',
    shard: null,
    tags: ['@e2e'],
    updateSnapshots: 'missing',
    updateSourceMethod: 'patch',
    version: '1.65.0',
    workers: 1,
  };
}

function project(name: string): FullProject {
  return {
    name,
    use: {},
    dependencies: [],
    grep: /.*/,
    grepInvert: null,
    ignoreSnapshots: false,
    metadata: {},
    outputDir: '/repo/test-results',
    repeatEach: 1,
    retries: 0,
    snapshotDir: '/repo',
    testDir: '/repo/tests',
    testIgnore: [],
    testMatch: '**/*.spec.ts',
    timeout: 30_000,
  };
}

describe('Playwright reporter API compatibility', () => {
  it('uses Suite.type when present and derives it from depth when absent', () => {
    expect(suiteType(suite('describe', 'Cart', suite('file', 'a.spec.ts')))).toBe('describe');
    const legacy = legacyTree('Cart', 'Checkout');
    const types: string[] = [];
    for (let node: Suite | undefined = legacy; node !== undefined; node = node.parent) {
      types.unshift(suiteType(node));
    }
    expect(types).toEqual(['root', 'project', 'file', 'describe', 'describe']);
  });

  it('uses TestCase.tags when present and derives title tags when absent', () => {
    const parent = legacyTree('Cart @suite', 'Checkout');
    expect(testTags(testCase('pays @smoke', parent, ['@from-playwright']))).toEqual([
      '@from-playwright',
    ]);
    // Playwright's own rule: `@`-tokens of describe titles, outermost first, then the test title.
    const legacy = without(testCase('pays @smoke @smoke', parent, []), 'tags');
    expect(testTags(legacy)).toEqual(['@suite', '@smoke', '@smoke']);
    expect(testTags(without(testCase('pays', legacyTree(), []), 'tags'))).toEqual([]);
  });

  it('reads TestResult.annotations, or TestCase.annotations before 1.52', () => {
    const test = testCase('pays', legacyTree(), []);
    expect(resultAnnotations(result([{ type: 'slow' }]), test)).toEqual([{ type: 'slow' }]);
    expect(resultAnnotations(without(result([]), 'annotations'), test)).toEqual([
      { type: 'issue', description: 'RW-1' },
    ]);
  });

  it('treats a missing error cause or step subtitle as absent', () => {
    const cause: TestError = { message: 'root cause' };
    expect(errorCause({ message: 'outer', cause })).toBe(cause);
    expect(errorCause({ message: 'outer' })).toBeUndefined();

    const step: TestStep = {
      title: 'Click',
      category: 'pw:api',
      duration: 1,
      startTime: new Date(0),
      annotations: [],
      attachments: [],
      steps: [],
      subtitle: 'button',
      titlePath: () => ['Click'],
    };
    expect(stepSubtitle(step)).toBe('button');
    expect(stepSubtitle({ ...step, subtitle: '' })).toBeUndefined();
    expect(stepSubtitle(without(step, 'subtitle'))).toBeUndefined();
  });

  it('falls back to all projects and no tags when FullConfig lacks them', () => {
    const alpha = project('alpha');
    const beta = project('beta');
    expect(activeProjects(config([alpha, beta], [beta]))).toEqual([beta]);
    expect(activeProjects(config([alpha, beta], []))).toEqual([alpha, beta]);
    const legacy = without(config([alpha, beta], [beta]), 'filteredProjects', 'tags');
    expect(activeProjects(legacy)).toEqual([alpha, beta]);
    expect(configTags(config([alpha], [alpha]))).toEqual(['@e2e']);
    expect(configTags(legacy)).toEqual([]);
  });
});
