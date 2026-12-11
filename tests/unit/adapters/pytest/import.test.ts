import { afterEach, describe, expect, it } from 'vitest';

import {
  createAdapterRegistry,
  importPytestResults,
  pytestAdapter,
  registerPytestAdapter,
  resolveConfig,
  validateReportDataset,
} from '../../../../src/index.js';
import { createTempProject, removeTempProject } from '../../../helpers/temp-project.js';

const roots: string[] = [];

function project(files: Record<string, string>): string {
  const root = createTempProject(files);
  roots.push(root);
  return root;
}

afterEach(() => {
  roots.splice(0).forEach(removeTempProject);
});

const SOURCE = {
  'tests/test_math.py': `import pytest


def test_add():
    assert 1 + 1 == 2


@pytest.mark.parametrize("n", [1, 2, 3])
def test_positive(n):
    assert n > 0


@pytest.mark.parametrize("n", [1])
def test_never_run(n):
    pass


class TestDivide:
    @pytest.mark.slow
    def test_by_zero(self):
        pass

    def test_not_run(self):
        pass
`,
};

/** xunit2-style XML (no file attribute), as pytest writes by default. */
const XML = `<?xml version="1.0" encoding="utf-8"?><testsuites><testsuite name="pytest" timestamp="2026-12-11T10:00:00+00:00" time="0.5">
<testcase classname="tests.test_math" name="test_add" time="0.1"/>
<testcase classname="tests.test_math" name="test_positive[1]" time="0.1"/>
<testcase classname="tests.test_math" name="test_positive[2]" time="0.1"><failure message="boom">tests/test_math.py:11: AssertionError</failure></testcase>
<testcase classname="tests.test_math" name="test_positive[3]" time="0.1"/>
<testcase classname="tests.test_math.TestDivide" name="test_by_zero" time="0.1"/>
<testcase classname="tests.test_math" name="test_generated" time="0.1"/>
</testsuite></testsuites>`;

describe('importPytestResults', () => {
  it('merges discovery with execution by stable identity, including parametrized instances', async () => {
    const rootDir = project({ ...SOURCE, 'report.xml': XML });
    const { dataset, discovery } = await importPytestResults({
      junitXmlPath: 'report.xml',
      rootDir,
    });
    expect(validateReportDataset(dataset).errors).toEqual([]);
    const rows = dataset.testCases.map((testCase) => [
      testCase.fullTitle,
      testCase.discovery?.discoverySource,
      dataset.results.filter((result) => result.testCaseId === testCase.id).length,
    ]);
    expect(rows).toEqual([
      ['test_add', 'hybrid', 1],
      ['test_positive[1]', 'hybrid', 1],
      ['test_positive[2]', 'hybrid', 1],
      ['test_positive[3]', 'hybrid', 1],
      ['TestDivide > test_by_zero', 'hybrid', 1],
      ['test_generated', 'execution', 1], // executed, not found in source
      ['test_never_run', 'static', 0], // one unexecuted test for the whole parametrized function
      ['TestDivide > test_not_run', 'static', 0],
    ]);
    // Instances keep the discovered markers; tags come from source because JUnit XML has none.
    const byZero = dataset.testCases.find((testCase) => testCase.title === 'test_by_zero');
    expect(byZero?.tags).toEqual(['slow']);
    const instance = dataset.testCases.find((testCase) => testCase.title === 'test_positive[2]');
    expect(instance?.discovery?.metadata?.modifiers).toEqual(['parametrize']);
    expect(instance?.relativeFilePath).toBe('tests/test_math.py');
    expect(dataset.discovery?.adapters.map((adapter) => adapter.id)).toEqual(['pytest']);
    expect(discovery?.summary.testsDiscovered).toBe(5);
    expect(dataset.diagnostics).toBeUndefined(); // the file mapping came from discovery, not a guess
  });

  it('keeps discovery and execution independent', async () => {
    const rootDir = project({ ...SOURCE, 'report.xml': XML });
    const executionOnly = await importPytestResults({
      junitXmlPath: 'report.xml',
      rootDir,
      discovery: { enabled: false },
    });
    expect(executionOnly.discovery).toBeUndefined();
    expect(executionOnly.dataset.discovery).toBeUndefined();
    expect(executionOnly.dataset.testCases).toHaveLength(6);

    const discoveryOnly = await pytestAdapter.discovery?.discover({
      rootDir,
      config: resolveConfig(),
    });
    expect(discoveryOnly?.testCases.map((testCase) => testCase.title)).toEqual([
      'test_add',
      'test_positive',
      'test_never_run',
      'test_by_zero',
      'test_not_run',
    ]);
  });

  it('reports a missing or malformed report as diagnostics and still lists discovered tests', async () => {
    const rootDir = project({ ...SOURCE, 'broken.xml': '<testsuites><testsuite><testcase' });
    const missing = await importPytestResults({ junitXmlPath: 'missing.xml', rootDir });
    expect(missing.dataset.diagnostics?.map((item) => item.code)).toEqual(['JUNIT_FILE_NOT_FOUND']);
    expect(missing.dataset.results).toEqual([]);
    expect(missing.dataset.testCases).toHaveLength(5);
    expect(
      missing.dataset.testCases.every(
        (testCase) => testCase.discovery?.discoverySource === 'static',
      ),
    ).toBe(true);

    const broken = await importPytestResults({ junitXmlPath: 'broken.xml', rootDir });
    expect(broken.dataset.diagnostics?.map((item) => item.code)).toEqual([
      'JUNIT_MALFORMED_XML',
      'JUNIT_NO_TIMESTAMP',
    ]);
    expect(validateReportDataset(broken.dataset).errors).toEqual([]);

    await expect(importPytestResults({ rootDir })).rejects.toThrow(TypeError);
  });

  it('registers through the adapter registry and normalizes XML without discovery', async () => {
    const registry = createAdapterRegistry();
    registerPytestAdapter(registry);
    expect(registry.listByCapability('execution').map((adapter) => adapter.id)).toEqual(['pytest']);
    expect(registry.listByCapability('discovery').map((adapter) => adapter.id)).toEqual(['pytest']);
    const rootDir = project(SOURCE);
    const result = await registry.getOrThrow('pytest').execution?.normalizeExecution({
      executionId: 'exec-1',
      config: resolveConfig(),
      rawData: { junitXml: XML, rootDir },
    });
    expect(result?.results).toHaveLength(6);
    expect(result?.execution.framework.id).toBe('pytest');
    expect(() =>
      pytestAdapter.execution?.normalizeExecution({
        executionId: 'x',
        config: resolveConfig(),
        rawData: 42,
      }),
    ).toThrow(TypeError);
  });
});
