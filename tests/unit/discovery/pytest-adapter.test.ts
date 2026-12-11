import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { discoverTests, type DiscoveryResult } from '../../../src/index.js';
import { createTempProject, removeTempProject } from '../../helpers/temp-project.js';

const roots: string[] = [];

async function discover(files: Record<string, string>): Promise<DiscoveryResult> {
  const root = createTempProject(files);
  roots.push(root);
  return discoverTests({ baseDir: root, discovery: { frameworks: ['pytest'] } });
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

describe('pytest discovery adapter', () => {
  it('discovers test functions, classes, nested classes, and their source locations', async () => {
    const result = await discover({
      'tests/test_users.py': `import pytest


def test_create():
    assert True


async def test_async_create():
    pass


def helper():
    pass


class TestLogin:
    def test_ok(self):
        pass

    def helper(self):
        pass

    class TestInner:
        def test_deep(self):
            pass


class Login:
    def test_not_collected(self):
        pass
`,
      'tests/checkout_test.py': `def testing_prefix():\n    pass\n`,
    });
    expect(titles(result).sort()).toEqual([
      'TestLogin > TestInner > test_deep',
      'TestLogin > test_ok',
      'test_async_create',
      'test_create',
      'testing_prefix',
    ]);
    const create = result.testCases.find((testCase) => testCase.title === 'test_create');
    expect(create).toMatchObject({
      framework: 'pytest',
      language: 'python',
      relativeFilePath: 'tests/test_users.py',
      suiteHierarchy: [],
      sourceLocation: { line: 4, column: 1 },
    });
    const deep = result.testCases.find((testCase) => testCase.title === 'test_deep');
    expect(deep?.suiteHierarchy).toEqual(['TestLogin', 'TestInner']);
    expect(deep?.sourceLocation).toMatchObject({ line: 24, column: 9 });
    expect(result.suites.map((suite) => suite.title).sort()).toEqual([
      'TestInner',
      'TestLogin',
      'tests/checkout_test.py',
      'tests/test_users.py',
    ]);
    expect(codes(result)).toEqual([]);
  });

  it('reads markers from decorators, aliases, and pytestmark as tags and modifiers', async () => {
    const result = await discover({
      'test_markers.py': `import pytest as pt
from pytest import mark as m

pytestmark = [pt.mark.api, pt.mark.timeout(5)]


@pt.mark.slow
@pt.mark.parametrize("a,b", [(1, 2), pt.param(3, 4, id="big")])
@pt.mark.parametrize("c", [1])
def test_add(a, b, c):
    pass


@m.skip(reason="later")
@m.usefixtures("db")
def test_skipped():
    pass


@pt.mark.xfail
class TestSuite:
    pytestmark = pt.mark.smoke

    @m.skipif(True, reason="x")
    def test_inner(self):
        pass


@pt.fixture
def test_data():
    return 1


@other.mark.ignored
def test_unknown_decorator():
    pass
`,
    });
    const byTitle = new Map(result.testCases.map((testCase) => [testCase.title, testCase]));
    expect([...byTitle.keys()].sort()).toEqual([
      'test_add',
      'test_inner',
      'test_skipped',
      'test_unknown_decorator',
    ]);
    expect(byTitle.get('test_add')?.tags).toEqual(['api', 'timeout', 'slow']);
    expect(byTitle.get('test_add')?.discovery?.metadata?.modifiers).toEqual(['parametrize']);
    // Decorated functions start at their first decorator, like pytest's own location.
    expect(byTitle.get('test_add')?.sourceLocation?.line).toBe(7);
    expect(byTitle.get('test_skipped')?.discovery?.metadata?.modifiers).toEqual(['skip']);
    expect(byTitle.get('test_inner')?.tags).toEqual(['api', 'timeout', 'smoke']);
    expect(byTitle.get('test_inner')?.discovery?.metadata?.modifiers).toEqual(['xfail', 'skipif']);
    expect(byTitle.get('test_unknown_decorator')?.tags).toEqual(['api', 'timeout']);
  });

  it('follows pytest collection rules for unittest classes, __init__, __test__, and inheritance', async () => {
    const result = await discover({
      'test_classes.py': `import unittest
from base import Shared


class TestBase:
    def test_shared(self):
        pass


class TestChild(TestBase):
    def test_own(self):
        pass


class TestRemote(Shared):
    def test_remote(self):
        pass


class LegacyCase(unittest.TestCase):
    def test_legacy(self):
        pass


class TestWithInit:
    def __init__(self):
        pass

    def test_never(self):
        pass


class TestDisabled:
    __test__ = False

    def test_never(self):
        pass
`,
      'test_off.py': `__test__ = False\n\ndef test_off():\n    pass\n`,
    });
    expect(titles(result).sort()).toEqual([
      'LegacyCase > test_legacy',
      'TestBase > test_shared',
      'TestChild > test_own',
      'TestChild > test_shared',
      'TestRemote > test_remote',
    ]);
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'PYTEST_CLASS_NOT_COLLECTED', severity: 'warning' }),
        expect.objectContaining({ code: 'INHERITED_TESTS_UNRESOLVED', severity: 'info' }),
      ]),
    );
  });

  it('reports dynamic and shadowed declarations instead of guessing', async () => {
    const result = await discover({
      'test_dynamic.py': `import sys

for name in ["a", "b"]:
    def test_loop():
        pass

if sys.platform == "win32":
    def test_windows_only():
        pass

test_alias = make_test()


def test_twice():
    pass


def test_twice():
    pass


class TestBlocks:
    try:
        def test_in_try(self):
            pass
    except Exception:
        pass
`,
    });
    expect(titles(result)).toEqual(['test_twice']);
    expect(result.testCases[0]?.sourceLocation?.line).toBe(18); // the last definition wins
    expect(codes(result).sort()).toEqual([
      'DYNAMIC_DECLARATION',
      'DYNAMIC_DECLARATION',
      'DYNAMIC_DECLARATION',
      'DYNAMIC_DECLARATION',
      'SHADOWED_TEST_DEFINITION',
    ]);
  });

  it('reports syntax errors, ignores non-test modules, and skips virtual environments', async () => {
    const result = await discover({
      'tests/test_broken.py': 'def test_broken(:\n    pass\n',
      'tests/conftest.py': 'def test_in_conftest():\n    pass\n',
      'tests/helpers.py': 'def test_in_helper():\n    pass\n',
      'tests/test_ok.py': 'def test_ok():\n    pass\n',
      '.venv/Lib/site-packages/pkg/test_pkg.py': 'def test_vendored():\n    pass\n',
      'env/lib/python3.12/site-packages/lib/test_lib.py': 'def test_vendored():\n    pass\n',
    });
    expect(titles(result)).toEqual(['test_ok']);
    expect(result.summary).toMatchObject({ filesWithParseErrors: 1, filesUnsupported: 0 });
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PARSE_ERROR',
        relativeFilePath: 'tests/test_broken.py',
        location: expect.objectContaining({ line: 1 }) as unknown,
      }),
    ]);
  });

  it('never imports or executes the files it reads', async () => {
    const files = {
      'conftest.py': `open("conftest-ran", "w").write("x")\n`,
      'test_side_effects.py': `import os
open("module-ran", "w").write("x")
os.system("echo pwned > system-ran")


def test_safe():
    open("test-ran", "w").write("x")
`,
    };
    const result = await discover(files);
    const root = roots.at(-1) ?? '';
    expect(titles(result)).toEqual(['test_safe']);
    expect(fs.readdirSync(root).sort()).toEqual(['conftest.py', 'test_side_effects.py']);
    expect(fs.existsSync(path.join(process.cwd(), 'module-ran'))).toBe(false);
  });
});
