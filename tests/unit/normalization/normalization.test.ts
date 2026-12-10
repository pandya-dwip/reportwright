import { describe, expect, it } from 'vitest';

import {
  calculateDurationMs,
  normalizeDurationMs,
  normalizeStatus,
  normalizeTimestamp,
} from '../../../src/index.js';

describe('Framework-neutral normalization utilities', () => {
  describe('normalizeStatus', () => {
    it('normalizes all supported ReportWright statuses while preserving rawStatus', () => {
      expect(normalizeStatus('passed')).toEqual({ status: 'passed', rawStatus: 'passed' });
      expect(normalizeStatus('PASS')).toEqual({ status: 'passed', rawStatus: 'PASS' });
      expect(normalizeStatus('failed')).toEqual({ status: 'failed', rawStatus: 'failed' });
      expect(normalizeStatus('skipped')).toEqual({ status: 'skipped', rawStatus: 'skipped' });
      expect(normalizeStatus('timedOut')).toEqual({ status: 'timedOut', rawStatus: 'timedOut' });
      expect(normalizeStatus('timed_out')).toEqual({ status: 'timedOut', rawStatus: 'timed_out' });
      expect(normalizeStatus('interrupted')).toEqual({
        status: 'interrupted',
        rawStatus: 'interrupted',
      });
      expect(normalizeStatus('expectedFailure')).toEqual({
        status: 'expectedFailure',
        rawStatus: 'expectedFailure',
      });
      expect(normalizeStatus('xfail')).toEqual({
        status: 'expectedFailure',
        rawStatus: 'xfail',
      });
    });

    it('maps unrecognized or empty statuses to unknown while preserving rawStatus', () => {
      expect(normalizeStatus('flaky-custom')).toEqual({
        status: 'unknown',
        rawStatus: 'flaky-custom',
      });
      expect(normalizeStatus('   ')).toEqual({
        status: 'unknown',
        rawStatus: '   ',
      });
    });

    it('allows adapters to override status semantics per framework', () => {
      const rspecOverrides = { pending: 'unknown' } as const;
      expect(normalizeStatus('pending', rspecOverrides)).toEqual({
        status: 'unknown',
        rawStatus: 'pending',
      });
      expect(normalizeStatus('pending')).toEqual({
        status: 'skipped',
        rawStatus: 'pending',
      });
    });
  });

  describe('normalizeDurationMs and calculateDurationMs', () => {
    it('converts explicit duration units into milliseconds', () => {
      expect(normalizeDurationMs(250)).toBe(250);
      expect(normalizeDurationMs(250, 'ms')).toBe(250);
      expect(normalizeDurationMs(1.5, 's')).toBe(1500);
      expect(normalizeDurationMs(5000, 'us')).toBe(5);
      expect(normalizeDurationMs(2_000_000, 'ns')).toBe(2);
      expect(normalizeDurationMs(0, 's')).toBe(0);
    });

    it('rejects negative, NaN, infinite, and unsupported duration units', () => {
      expect(() => normalizeDurationMs(-1)).toThrow(RangeError);
      expect(() => normalizeDurationMs(Number.NaN)).toThrow(RangeError);
      expect(() => normalizeDurationMs(Number.POSITIVE_INFINITY, 's')).toThrow(RangeError);
      expect(() => normalizeDurationMs(10, 'hours' as never)).toThrow(RangeError);
    });

    it('computes elapsed duration between two valid timestamps', () => {
      expect(calculateDurationMs('2026-12-10T08:00:00.000Z', '2026-12-10T08:00:02.500Z')).toBe(
        2500,
      );
      expect(calculateDurationMs(1000, 1250)).toBe(250);
    });

    it('rejects inverted timestamp ranges', () => {
      expect(() =>
        calculateDurationMs('2026-12-10T08:00:05.000Z', '2026-12-10T08:00:01.000Z'),
      ).toThrow(RangeError);
    });
  });

  describe('normalizeTimestamp', () => {
    it('normalizes ISO strings, Date instances, and epoch millisecond numbers to UTC ISO 8601', () => {
      expect(normalizeTimestamp('2026-12-10T08:30:00+02:00')).toBe('2026-12-10T06:30:00.000Z');
      expect(normalizeTimestamp(new Date('2026-12-10T08:30:00.000Z'))).toBe(
        '2026-12-10T08:30:00.000Z',
      );
      expect(normalizeTimestamp(Date.UTC(2026, 11, 10, 8, 30, 0))).toBe('2026-12-10T08:30:00.000Z');
    });

    it('rejects invalid timestamp strings, numbers, dates, and unsupported types', () => {
      expect(() => normalizeTimestamp('')).toThrow(RangeError);
      expect(() => normalizeTimestamp('not-a-timestamp')).toThrow(RangeError);
      expect(() => normalizeTimestamp(Number.NaN)).toThrow(RangeError);
      expect(() => normalizeTimestamp(Number.POSITIVE_INFINITY)).toThrow(RangeError);
      expect(() => normalizeTimestamp(new Date('invalid'))).toThrow(RangeError);
      expect(() => normalizeTimestamp(null as never)).toThrow(TypeError);
    });
  });
});
