import type { TestStatus } from '../../core/models/common.js';

export const STATUS_LABEL: Readonly<Record<TestStatus, string>> = {
  passed: 'Passed',
  failed: 'Failed',
  timedOut: 'Timed out',
  interrupted: 'Interrupted',
  skipped: 'Skipped',
  expectedFailure: 'Expected failure',
  unknown: 'Unknown',
};

/** Statuses ordered from most to least severe. */
export const STATUS_SEVERITY: readonly TestStatus[] = [
  'failed',
  'timedOut',
  'interrupted',
  'unknown',
  'expectedFailure',
  'passed',
  'skipped',
];

export function severityRank(status: TestStatus): number {
  return STATUS_SEVERITY.indexOf(status);
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) {
    return '—';
  }
  if (ms < 1000) {
    return `${String(Math.round(ms))} ms`;
  }
  const seconds = ms / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(seconds < 10 ? 2 : 1)} s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${String(minutes)}m ${String(Math.round(seconds % 60))}s`;
  }
  return `${String(Math.floor(minutes / 60))}h ${String(minutes % 60)}m`;
}

export function formatDateTime(iso: string | undefined): string {
  if (iso === undefined) {
    return '—';
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
}

export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes)) {
    return '—';
  }
  if (bytes < 1024) {
    return `${String(bytes)} B`;
  }
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit] ?? 'GB'}`;
}

export function formatPercent(ratio: number | null): string {
  if (ratio === null) {
    return '—';
  }
  const percent = ratio * 100;
  return `${percent === 100 || percent === 0 ? percent.toFixed(0) : percent.toFixed(1)}%`;
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count.toLocaleString()} ${count === 1 ? singular : pluralForm}`;
}

export function formatLocation(
  location:
    { readonly filePath?: string; readonly line: number; readonly column?: number } | undefined,
  fallbackFile?: string,
): string | undefined {
  if (location === undefined) {
    return fallbackFile;
  }
  const file = location.filePath ?? fallbackFile ?? '';
  return `${file}:${String(location.line)}${location.column !== undefined ? `:${String(location.column)}` : ''}`;
}
