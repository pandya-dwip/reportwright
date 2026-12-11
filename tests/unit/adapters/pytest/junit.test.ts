import { describe, expect, it } from 'vitest';

import { convertPytestJUnit } from '../../../../src/adapters/pytest/junit.js';
import { parseXml } from '../../../../src/adapters/pytest/xml.js';
import { resolveConfig } from '../../../../src/index.js';

const config = resolveConfig({ title: 'API tests', projectName: 'api' });
const FALLBACK = '2026-12-11T00:00:00.000Z';

function convert(xml: string, isFile?: (relativeFilePath: string) => boolean) {
  return convertPytestJUnit(xml, {
    config,
    executionId: 'exec-1',
    fallbackTimestamp: FALLBACK,
    ...(isFile !== undefined ? { isFile } : {}),
  });
}

function suite(
  body: string,
  attributes = 'timestamp="2026-12-11T09:17:22.352257+05:30" time="1.250"',
): string {
  return `<?xml version="1.0" encoding="utf-8"?><testsuites name="pytest tests"><testsuite name="pytest" ${attributes} hostname="ci-01">${body}</testsuite></testsuites>`;
}

describe('XML reader', () => {
  it('reads elements, attributes, entities, CDATA, and comments', () => {
    const { root, error } = parseXml(
      '﻿<?xml version="1.0"?><!-- c --><a x="1 &lt; 2" y=\'&#65;&#x42;\'><b>t &amp; <![CDATA[<raw>]]></b><c/></a>',
    );
    expect(error).toBeUndefined();
    expect(root?.attributes).toEqual({ x: '1 < 2', y: 'AB' });
    expect(root?.children.map((child) => [child.name, child.text, child.closed])).toEqual([
      ['b', 't & <raw>', true],
      ['c', '', true],
    ]);
  });

  it('never expands DTD entities', () => {
    const { error } = parseXml(
      '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd"><!ENTITY y "yyyy">]><a>&x;&y;</a>',
    );
    expect(error?.message).toBe('Unknown entity "&x;".');
  });

  it('returns the partial tree of a truncated or malformed document', () => {
    const truncated = parseXml('<a>\n<b>done</b>\n<c>cut');
    expect(truncated.error).toEqual({ message: 'The document ended before "</c>".', line: 3 });
    expect(truncated.root?.children.map((child) => [child.name, child.closed])).toEqual([
      ['b', true],
      ['c', false],
    ]);
    expect(parseXml('<a><b></a>').error?.message).toBe(
      'Unexpected end tag "</a>"; expected "</b>".',
    );
    expect(parseXml('<a/><b/>').error?.message).toBe('More than one root element.');
    expect(parseXml('not xml').error?.message).toBe('Text outside the root element.');
  });

  it('rejects hostile nesting depth instead of exhausting the stack', () => {
    const depth = 20_000;
    const xml = '<testsuite>'.repeat(depth) + '<testcase/>' + '</testsuite>'.repeat(depth);
    expect(parseXml(xml).error?.message).toBe('Elements are nested more than 256 levels deep.');
    expect(convert(xml).diagnostics.map((diagnostic) => diagnostic.code)).toContain(
      'JUNIT_MALFORMED_XML',
    );
  });

  it('parses large single-line documents in linear time with correct line numbers', () => {
    const count = 40_000;
    const body = Array.from({ length: count }, (_, i) => `<testcase name="t${String(i)}"/>`);
    const started = performance.now();
    const { root, error } = parseXml(`<testsuite>${body.join('')}</testsuite>`);
    // Quadratic line counting took ~9 s here; linear parsing takes well under a second.
    expect(performance.now() - started).toBeLessThan(3000);
    expect(error).toBeUndefined();
    expect(root?.children).toHaveLength(count);
    expect(parseXml('<a>\n\n<b/>\n<c/></a>').root?.children.map((child) => child.line)).toEqual([
      3, 4,
    ]);
  });
});

describe('pytest JUnit XML conversion', () => {
  it('maps passed, failed, error, skipped, xfail, and xpass outcomes', () => {
    const data = convert(
      suite(`
<testcase classname="tests.api.test_users" name="test_pass" file="tests/api/test_users.py" line="6" time="0.001"/>
<testcase classname="tests.api.test_users" name="test_fail" file="tests/api/test_users.py" line="9" time="0.017"><failure message="AssertionError: user mismatch&#10;assert #x1B[33m'Bob'#x1B[39;49;00m == 'Ada'">def test_fail():
&gt;       assert {"name": "Bob"} == expected, "user mismatch"
E       AssertionError: user mismatch

tests\\api\\test_users.py:12: AssertionError</failure></testcase>
<testcase classname="tests.api.test_users" name="test_error" file="tests/api/test_users.py" line="17" time="0.000"><error message="failed on setup with &quot;RuntimeError: database unavailable&quot;">E       RuntimeError: database unavailable

tests\\api\\test_users.py:5: RuntimeError</error></testcase>
<testcase classname="tests.api.test_users" name="test_skipped" file="tests/api/test_users.py" line="13" time="0.000"><skipped type="pytest.skip" message="not ready">/abs/tests/api/test_users.py:14: not ready</skipped></testcase>
<testcase classname="tests.api.test_users" name="test_xfail" file="tests/api/test_users.py" line="20" time="0.000"><skipped type="pytest.xfail" message="known bug"/></testcase>
<testcase classname="tests.api.test_users" name="test_xpass_strict" file="tests/api/test_users.py" line="24" time="0.000"><failure message="[XPASS(strict)] fixed?"/></testcase>`),
    );
    const outcome = data.results.map((result) => {
      const testCase = data.testCases.find((candidate) => candidate.id === result.testCaseId);
      return [testCase?.title, result.status, result.rawStatus];
    });
    expect(outcome).toEqual([
      ['test_pass', 'passed', 'passed'],
      ['test_fail', 'failed', 'failed'],
      ['test_error', 'failed', 'error'],
      ['test_skipped', 'skipped', 'skipped'],
      ['test_xfail', 'expectedFailure', 'xfail'],
      ['test_xpass_strict', 'failed', 'failed'],
    ]);
    const failed = data.results[1]?.attempts[0];
    expect(failed?.durationMs).toBe(17);
    expect(failed?.errors?.[0]).toEqual({
      message: "AssertionError: user mismatch\nassert 'Bob' == 'Ada'",
      name: 'AssertionError',
      stack:
        'def test_fail():\n>       assert {"name": "Bob"} == expected, "user mismatch"\nE       AssertionError: user mismatch\n\ntests\\api\\test_users.py:12: AssertionError',
      location: { filePath: 'tests/api/test_users.py', line: 12 },
    });
    expect(data.results[2]?.attempts[0]?.errors?.[0]?.name).toBe('RuntimeError');
    expect(data.results[3]?.attempts[0]?.metadata).toEqual({
      annotations: [{ type: 'skip', description: 'not ready' }],
    });
    expect(data.results[4]?.attempts[0]?.metadata).toEqual({
      annotations: [{ type: 'xfail', description: 'known bug' }],
    });
  });

  it('builds identities, hierarchy, locations, and the execution from the XML', () => {
    const data = convert(
      suite(`
<testcase classname="tests.api.test_users.TestLogin.TestInner" name="test_deep" file="tests\\api\\test_users.py" line="36" time="0.5"/>
<testcase classname="tests.api.test_users" name="test_lt[3-3]" file="tests/api/test_users.py" line="28" time="0.25"/>`),
    );
    const [deep, param] = data.testCases;
    expect(deep).toMatchObject({
      title: 'test_deep',
      fullTitle: 'TestLogin > TestInner > test_deep',
      relativeFilePath: 'tests/api/test_users.py',
      suiteHierarchy: ['TestLogin', 'TestInner'],
      sourceLocation: { filePath: 'tests/api/test_users.py', line: 37 },
      framework: 'pytest',
      language: 'python',
      discovery: {
        discoverySource: 'execution',
        externalId: 'tests/api/test_users.py::TestLogin::TestInner::test_deep',
      },
    });
    expect(param?.metadata).toMatchObject({ parameterId: '3-3' });
    expect(data.suites.map((item) => item.fullTitle ?? item.title)).toEqual([
      'tests/api/test_users.py',
      'TestLogin',
      'TestLogin > TestInner',
    ]);
    expect(data.execution).toMatchObject({
      startedAt: '2026-12-11T03:47:22.352Z',
      durationMs: 1250,
      finishedAt: '2026-12-11T03:47:23.602Z',
      operatingSystem: { platform: 'unknown' },
      framework: { id: 'pytest', name: 'pytest' },
      metadata: { metadata: { source: 'junit-xml', hostname: 'ci-01' } },
      resultIds: data.results.map((result) => result.id),
    });
    expect(data.diagnostics).toEqual([]);
  });

  it('maps xunit2 class paths to files through existing files, then by convention', () => {
    const xml = suite(`
<testcase classname="tests.test_cart.TestCart" name="test_add" time="0"/>
<testcase classname="pkg.TestTools.test_tools" name="test_x" time="0"/>`);
    const withFiles = convert(xml, (file) =>
      ['tests/test_cart.py', 'pkg/TestTools/test_tools.py'].includes(file),
    );
    expect(
      withFiles.testCases.map((testCase) => [testCase.relativeFilePath, testCase.fullTitle]),
    ).toEqual([
      ['tests/test_cart.py', 'TestCart > test_add'],
      ['pkg/TestTools/test_tools.py', 'test_x'],
    ]);
    expect(withFiles.diagnostics).toEqual([]);

    const guessed = convert(xml);
    expect(guessed.testCases[0]).toMatchObject({
      relativeFilePath: 'tests/test_cart.py',
      suiteHierarchy: ['TestCart'],
    });
    expect(guessed.diagnostics.map((item) => item.code)).toEqual(['PYTEST_FILE_INFERRED']);
  });

  it('keeps rerun attempts, merges teardown errors, and never reports a rerun as passed', () => {
    const data = convert(
      suite(`
<testcase classname="tests.test_flaky" name="test_flaky" file="tests/test_flaky.py" line="2" time="0.002"/>
<testcase classname="tests.test_flaky" name="test_flaky" file="tests/test_flaky.py" line="2" time="0.001"/>
<testcase classname="tests.test_flaky" name="test_teardown" file="tests/test_flaky.py" line="8" time="0.001"><failure message="AssertionError: body fails">x</failure></testcase>
<testcase classname="tests.test_flaky" name="test_teardown" file="tests/test_flaky.py" line="8" time="0.002"><error message="failed on teardown with &quot;RuntimeError: boom&quot;">tests/test_flaky.py:10: RuntimeError</error></testcase>`),
    );
    const [flaky, teardown] = data.results;
    expect(
      flaky?.attempts.map((attempt) => [attempt.attemptNumber, attempt.status, attempt.rawStatus]),
    ).toEqual([
      [1, 'unknown', 'rerun'],
      [2, 'passed', 'passed'],
    ]);
    expect(flaky).toMatchObject({ status: 'passed', retryCount: 1, durationMs: 3 });
    expect(teardown?.attempts).toHaveLength(1);
    expect(teardown?.attempts[0]?.errors?.map((error) => error.message)).toEqual([
      'AssertionError: body fails',
      'failed on teardown with "RuntimeError: boom"',
    ]);
    expect(teardown?.attempts[0]?.durationMs).toBe(3);
    expect(data.diagnostics.map((item) => item.code)).toEqual(['JUNIT_RERUN_WITHOUT_DETAILS']);
  });

  it('keeps captured output and properties, and reports collection errors as global errors', () => {
    const data = convert(
      suite(`
<testcase classname="tests.test_out" name="test_out" file="tests/test_out.py" line="0" time="0.1"><properties><property name="ticket" value="QA-12"/></properties><system-out>hello #x1B[32mgreen#x1B[0m</system-out><system-err>warn</system-err></testcase>
<testcase classname="" name="tests.test_broken" time="0"><error message="collection failure">ImportError while importing test module</error></testcase>`),
    );
    const attempt = data.results[0]?.attempts[0];
    expect(attempt?.metadata).toEqual({ annotations: [{ type: 'ticket', description: 'QA-12' }] });
    expect(
      attempt?.attachments?.map((attachment) => [attachment.name, attachment.contentType]),
    ).toEqual([
      ['stdout', 'text/plain'],
      ['stderr', 'text/plain'],
    ]);
    const stdout = attempt?.attachments?.[0];
    expect(new TextDecoder().decode(data.attachmentBodies.get(stdout?.id ?? ''))).toBe(
      'hello green',
    );
    expect(data.testCases).toHaveLength(1);
    expect(data.globalErrors[0]?.error.message).toBe(
      'Collection error in tests.test_broken: collection failure',
    );
    expect(data.diagnostics.map((item) => item.code)).toEqual(['PYTEST_COLLECTION_ERROR']);
  });

  it('checks each candidate file path once, however many testcases share it', () => {
    const checked: string[] = [];
    const body = Array.from(
      { length: 50 },
      (_, i) => `<testcase classname="tests.test_api.TestUsers" name="test_${String(i)}"/>`,
    ).join('');
    convert(suite(body), (candidate) => {
      checked.push(candidate);
      return candidate === 'tests/test_api.py';
    });
    expect(checked.length).toBeGreaterThan(0);
    expect(new Set(checked).size).toBe(checked.length);
  });

  it('imports what it can from malformed, truncated, or unexpected XML', () => {
    const truncated = convert(
      suite(
        `<testcase classname="t.test_a" name="test_one" file="t/test_a.py" time="0"/><testcase classname="t.test_a" name="test_two" file="t/test_a.py" time="0"><failure message="cut`,
      ).slice(0, -1),
    );
    expect(truncated.testCases.map((testCase) => testCase.title)).toEqual(['test_one']);
    expect(truncated.diagnostics.map((item) => item.code)).toEqual(['JUNIT_MALFORMED_XML']);

    const incomplete = convert(
      suite('<testcase classname="t.test_a" name="test_one" file="t/test_a.py" time="0"/>').replace(
        '</testsuite></testsuites>',
        '',
      ),
    );
    expect(incomplete.results).toHaveLength(1);
    expect(incomplete.diagnostics.map((item) => item.code)).toEqual(['JUNIT_INCOMPLETE']);

    expect(convert('<html><body/></html>').diagnostics.map((item) => item.code)).toEqual([
      'JUNIT_UNKNOWN_FORMAT',
    ]);
    expect(convert('').diagnostics.map((item) => item.code)).toEqual(['JUNIT_MALFORMED_XML']);

    const noStamp = convert(
      suite(
        '<testcase classname="t.test_a" name="test_one" file="t/test_a.py"/><testcase classname="t.test_a" file="t/test_a.py"/>',
        '',
      ),
    );
    expect(noStamp.execution.startedAt).toBe(FALLBACK);
    expect(noStamp.diagnostics.map((item) => item.code)).toEqual([
      'JUNIT_NO_TIMESTAMP',
      'JUNIT_INVALID_TESTCASE',
    ]);
  });
});
