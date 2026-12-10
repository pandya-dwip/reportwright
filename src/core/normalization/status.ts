import type { TestStatus } from '../models/common.js';

/**
 * Result of normalizing a framework-native status string into a `TestStatus`.
 */
export interface NormalizedStatusResult {
  /** Normalized ReportWright test status. */
  readonly status: TestStatus;
  /** Original framework-reported status string, preserved verbatim. */
  readonly rawStatus: string;
}

const DEFAULT_STATUS_MAP: Readonly<Record<string, TestStatus>> = {
  passed: 'passed',
  pass: 'passed',
  success: 'passed',
  ok: 'passed',
  failed: 'failed',
  fail: 'failed',
  failure: 'failed',
  error: 'failed',
  errored: 'failed',
  skipped: 'skipped',
  skip: 'skipped',
  ignored: 'skipped',
  disabled: 'skipped',
  pending: 'skipped',
  timedout: 'timedOut',
  timed_out: 'timedOut',
  'timed-out': 'timedOut',
  timeout: 'timedOut',
  interrupted: 'interrupted',
  aborted: 'interrupted',
  cancelled: 'interrupted',
  canceled: 'interrupted',
  expectedfailure: 'expectedFailure',
  expected_failure: 'expectedFailure',
  'expected-failure': 'expectedFailure',
  xfail: 'expectedFailure',
  unknown: 'unknown',
};

/**
 * Normalizes a framework-reported status string into a ReportWright `TestStatus`
 * while preserving the original `rawStatus`.
 *
 * Adapters can supply `overrides` to enforce framework-specific interpretations
 * (for example, mapping `"pending"` or `"error"` differently per framework) instead
 * of assuming identical status strings share identical semantics across frameworks.
 */
export function normalizeStatus(
  rawStatus: string,
  overrides?: Readonly<Record<string, TestStatus>>,
): NormalizedStatusResult {
  const key = rawStatus.trim().toLowerCase();

  if (key.length === 0) {
    return { status: 'unknown', rawStatus };
  }

  if (overrides !== undefined) {
    const exactOverride = Object.hasOwn(overrides, rawStatus) ? overrides[rawStatus] : undefined;
    if (exactOverride !== undefined) {
      return { status: exactOverride, rawStatus };
    }

    const lowerOverride = Object.hasOwn(overrides, key) ? overrides[key] : undefined;
    if (lowerOverride !== undefined) {
      return { status: lowerOverride, rawStatus };
    }
  }

  const mapped = Object.hasOwn(DEFAULT_STATUS_MAP, key) ? DEFAULT_STATUS_MAP[key] : undefined;
  return {
    status: mapped ?? 'unknown',
    rawStatus,
  };
}
