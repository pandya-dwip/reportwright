import { describe, expect, it } from 'vitest';

import {
  CURRENT_REPORT_SCHEMA_VERSION,
  escapeJsonForHtml,
  parseReportDocument,
  ReportValidationError,
  serializeReportDocument,
  toJsonCompatible,
  type ReportDocument,
} from '../../../src/index.js';
import { buildDataset } from '../../fixtures/report-dataset.js';

function documentFor(dataset = buildDataset()): ReportDocument {
  return {
    format: 'reportwright-report',
    schemaVersion: dataset.metadata.schemaVersion,
    generator: { name: 'reportwright', version: '0.1.0', generatedAt: '2026-12-10T10:00:00.000Z' },
    settings: { title: 'Cart Suite', theme: 'light', includePassedTests: true },
    dataset,
    assets: {},
    summary: {} as ReportDocument['summary'],
    failureGroups: [],
    warnings: [],
  };
}

describe('toJsonCompatible', () => {
  it('omits undefined properties instead of writing null', () => {
    const { value, issues } = toJsonCompatible({ a: 1, b: undefined, list: [1, undefined] });
    expect(value).toEqual({ a: 1, list: [1, null] });
    expect(JSON.stringify(value)).not.toContain('"b"');
    expect(issues).toEqual([]);
  });

  it('converts or drops unserializable values with warnings, without mutating input', () => {
    const circular: Record<string, unknown> = { name: 'loop' };
    circular.self = circular;
    const input = {
      date: new Date('2026-12-10T10:00:00.000Z'),
      big: 10n,
      nan: Number.NaN,
      fn: () => 1,
      buffer: Buffer.from('x'),
      map: new Map([[1, 2]]),
      circular,
    };
    const { value, issues } = toJsonCompatible(input);
    expect(value).toEqual({
      date: '2026-12-10T10:00:00.000Z',
      big: '10',
      nan: null,
      circular: { name: 'loop' },
    });
    expect(issues.map((issue) => issue.path)).toEqual([
      '$.big',
      '$.nan',
      '$.fn',
      '$.buffer',
      '$.map',
      '$.circular.self',
    ]);
    expect(circular.self).toBe(circular);
  });

  it('keeps shared (non-circular) references', () => {
    const shared = { id: 1 };
    expect(toJsonCompatible({ a: shared, b: shared }).value).toEqual({
      a: { id: 1 },
      b: { id: 1 },
    });
  });
});

describe('escapeJsonForHtml', () => {
  it('neutralizes sequences that could end the script element', () => {
    const json = JSON.stringify({ title: '</script><script>alert(1)</script><!-- & \u2028\u2029' });
    const escaped = escapeJsonForHtml(json);
    expect(escaped).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(escaped)).toEqual(JSON.parse(json));
  });
});

describe('report document serialization', () => {
  it('round-trips unicode, special characters, and large messages', () => {
    const dataset = buildDataset();
    const longMessage = `✓ 日本語 émoji 🚀 "quotes" \\ back\n${'x'.repeat(200_000)}`;
    const modified = {
      ...dataset,
      testCases: dataset.testCases.map((testCase, index) =>
        index === 0 ? { ...testCase, title: 'ünïcödé <b>bold</b> & "quoted"' } : testCase,
      ),
      globalErrors: [{ error: { message: longMessage }, timestamp: '2026-12-10T10:00:00.000Z' }],
    };
    const parsed = parseReportDocument(serializeReportDocument(documentFor(modified)));
    expect(parsed.dataset.testCases[0]?.title).toBe('ünïcödé <b>bold</b> & "quoted"');
    expect(parsed.dataset.globalErrors?.[0]?.error.message).toBe(longMessage);
    expect(parsed.schemaVersion).toBe(CURRENT_REPORT_SCHEMA_VERSION);
    expect(parsed.dataset.metadata.schemaVersion).toBe(CURRENT_REPORT_SCHEMA_VERSION);
  });

  it('still reads schema 1.0.0 documents written before discovery data existed', () => {
    const base = buildDataset();
    const v1 = {
      ...base,
      metadata: { ...base.metadata, schemaVersion: '1.0.0' },
      testCases: base.testCases.map(({ discovery: _discovery, ...testCase }) => testCase),
    } as typeof base;
    const parsed = parseReportDocument(
      serializeReportDocument({ ...documentFor(v1), schemaVersion: '1.0.0' }),
    );
    expect(parsed.schemaVersion).toBe('1.0.0');
    expect(parsed.dataset.testCases).toHaveLength(base.testCases.length);
  });

  it('rejects malformed JSON, foreign documents, incompatible versions, and invalid datasets', () => {
    expect(() => parseReportDocument('{nope')).toThrow(ReportValidationError);
    expect(() => parseReportDocument('{"format":"other"}')).toThrow(/Not a ReportWright/);
    expect(() =>
      parseReportDocument(JSON.stringify({ ...documentFor(), schemaVersion: '9.0.0' })),
    ).toThrow(/Unsupported report schema version/);

    const broken = documentFor();
    const invalid = {
      ...broken,
      dataset: {
        ...broken.dataset,
        results: [{ ...broken.dataset.results[0], testCaseId: 'ghost' }],
      },
    };
    try {
      parseReportDocument(JSON.stringify(invalid));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ReportValidationError);
      expect((error as ReportValidationError).issues.map((issue) => issue.code)).toContain(
        'RESULT_UNKNOWN_TEST_CASE',
      );
    }
  });
});
