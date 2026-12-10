import type { TestStatus } from '../../core/models/common.js';
import type { TestResult } from '../../core/models/test-result.js';
import { isFailingResult, isFlakyResult } from '../../generator/summary.js';
import { statusBar, statusDonut } from '../components/charts.js';
import { errorView } from '../components/error-view.js';
import {
  card,
  emptyState,
  flakyBadge,
  pageHeader,
  statCard,
  statusBadge,
} from '../components/ui.js';
import type { ReportIndex } from '../scripts/data.js';
import { h } from '../scripts/dom.js';
import {
  formatDateTime,
  formatDuration,
  formatPercent,
  plural,
  severityRank,
  STATUS_LABEL,
} from '../scripts/format.js';
import { hrefFor } from '../scripts/router.js';

const TILE_STATUSES: readonly TestStatus[] = [
  'passed',
  'failed',
  'timedOut',
  'interrupted',
  'skipped',
  'expectedFailure',
];

function groupTable(
  rows: ReportIndex['doc']['summary']['byProject'],
  filterKey: 'project' | 'browser',
): HTMLElement {
  return h(
    'ul',
    { class: 'rw-group-list' },
    rows.map((row) =>
      h(
        'li',
        null,
        h(
          'div',
          { class: 'rw-group-head' },
          h(
            'a',
            { href: hrefFor(['tests'], { [filterKey]: row.name }), class: 'rw-link' },
            row.name,
          ),
          h(
            'span',
            { class: 'rw-muted' },
            `${String(row.counts.passed)}/${String(row.total)} passed`,
            row.flaky > 0 ? ` · ${String(row.flaky)} flaky` : '',
          ),
        ),
        statusBar(row.counts, row.total),
      ),
    ),
  );
}

function noteworthy(index: ReportIndex): HTMLElement {
  const priority = (result: TestResult): number =>
    isFailingResult(result) ? 0 : isFlakyResult(result) ? 1 : 2;
  const results = [...index.doc.dataset.results]
    .sort(
      (a, b) =>
        priority(a) - priority(b) ||
        severityRank(a.status) - severityRank(b.status) ||
        b.durationMs - a.durationMs,
    )
    .slice(0, 10);
  if (results.length === 0) {
    return emptyState('No results', 'No tests produced a result in this run.');
  }
  return h(
    'div',
    { class: 'rw-table-wrap' },
    h(
      'table',
      { class: 'rw-table' },
      h(
        'thead',
        null,
        h(
          'tr',
          null,
          h('th', null, 'Test'),
          h('th', null, 'Project'),
          h('th', null, 'Status'),
          h('th', { class: 'rw-num' }, 'Duration'),
          h('th', { class: 'rw-num' }, 'Attempts'),
        ),
      ),
      h(
        'tbody',
        null,
        results.map((result) => {
          const testCase = index.testCaseById.get(result.testCaseId)?.testCase;
          return h(
            'tr',
            null,
            h(
              'td',
              null,
              h(
                'a',
                {
                  class: 'rw-link rw-strong',
                  href: hrefFor(['test', result.testCaseId], { result: result.id }),
                },
                testCase?.title ?? result.testCaseId,
              ),
              h(
                'div',
                { class: 'rw-muted rw-small rw-mono' },
                testCase?.relativeFilePath ?? testCase?.filePath ?? '',
              ),
            ),
            h('td', null, result.projectName ?? '—'),
            h(
              'td',
              null,
              h(
                'div',
                { class: 'rw-inline' },
                statusBadge(result.status),
                isFlakyResult(result) ? flakyBadge() : null,
              ),
            ),
            h('td', { class: 'rw-num' }, formatDuration(result.durationMs)),
            h('td', { class: 'rw-num' }, String(result.attempts.length)),
          );
        }),
      ),
    ),
  );
}

function discoveryCard(coverage: ReportIndex['doc']['summary']['discovery']): HTMLElement {
  if (coverage === null) {
    return statCard('Discovery coverage', '—', 'Static discovery did not run for this report');
  }
  return statCard(
    'Discovery coverage',
    formatPercent(coverage.coverage),
    coverage.discovered === 0
      ? 'No tests found in source'
      : [
          `${coverage.executed.toLocaleString()} of ${plural(coverage.discovered, 'discovered test')} executed`,
          coverage.unexecuted > 0
            ? [
                ' · ',
                h(
                  'a',
                  {
                    class: 'rw-link',
                    href: hrefFor(['tests'], { discovery: 'unexecuted', status: 'all' }),
                  },
                  `${coverage.unexecuted.toLocaleString()} not executed`,
                ),
              ]
            : null,
        ],
  );
}

export function renderOverview(index: ReportIndex): HTMLElement {
  const { summary, dataset } = index.doc;
  const execution = dataset.executions[0];
  const results = summary.results;
  const testCases = summary.testCases;

  const subtitleParts = [
    execution !== undefined ? `Started ${formatDateTime(execution.startedAt)}` : undefined,
    summary.durationMs !== null ? `ran for ${formatDuration(summary.durationMs)}` : undefined,
    index.projects.length > 0 ? plural(index.projects.length, 'project') : undefined,
  ].filter((part) => part !== undefined);

  const kpis = h(
    'div',
    { class: 'rw-kpis' },
    statCard(
      'Pass rate',
      formatPercent(results.passRate),
      results.passRate === null
        ? 'No executed, non-skipped results'
        : `${results.counts.passed.toLocaleString()} passed of ${(results.total - results.counts.skipped).toLocaleString()} run`,
      'accent',
    ),
    statCard(
      'Test cases',
      testCases.total.toLocaleString(),
      testCases.notExecuted > 0
        ? `${testCases.executed.toLocaleString()} executed · ${testCases.notExecuted.toLocaleString()} not executed`
        : `${plural(results.total, 'result')} across ${plural(Math.max(index.projects.length, 1), 'project')}`,
    ),
    statCard(
      'Duration',
      formatDuration(summary.durationMs),
      summary.durationMs === null ? 'Not reported by the runner' : 'Total execution time',
    ),
    statCard(
      'Retries',
      results.retries.toLocaleString(),
      results.flaky > 0
        ? `${plural(results.flaky, 'flaky result')} passed after retry`
        : 'No flaky results',
    ),
    discoveryCard(summary.discovery),
    statCard(
      'Attachments',
      summary.attachments.total.toLocaleString(),
      summary.attachments.total > 0
        ? `${summary.attachments.available.toLocaleString()} available in report`
        : 'None recorded',
    ),
  );

  const tiles = h(
    'div',
    { class: 'rw-status-tiles' },
    TILE_STATUSES.map((status) =>
      h(
        'a',
        { class: `rw-status-tile rw-tile-${status}`, href: hrefFor(['tests'], { status }) },
        h('span', { class: `rw-legend-dot rw-fill-${status}` }),
        h('span', { class: 'rw-status-tile-label' }, STATUS_LABEL[status]),
        h('span', { class: 'rw-status-tile-value' }, results.counts[status].toLocaleString()),
      ),
    ),
    results.flaky > 0
      ? h(
          'a',
          { class: 'rw-status-tile rw-tile-flaky', href: hrefFor(['tests'], { status: 'flaky' }) },
          h('span', { class: 'rw-legend-dot rw-fill-flaky' }),
          h('span', { class: 'rw-status-tile-label' }, 'Flaky'),
          h('span', { class: 'rw-status-tile-value' }, results.flaky.toLocaleString()),
        )
      : null,
    testCases.notExecuted > 0
      ? h(
          'a',
          { class: 'rw-status-tile', href: hrefFor(['tests'], { status: 'notExecuted' }) },
          h('span', { class: 'rw-legend-dot rw-fill-unknown' }),
          h('span', { class: 'rw-status-tile-label' }, 'Not executed'),
          h('span', { class: 'rw-status-tile-value' }, testCases.notExecuted.toLocaleString()),
        )
      : null,
  );

  const charts = h(
    'div',
    { class: 'rw-grid-3' },
    card(
      'Status distribution',
      results.total > 0
        ? statusDonut(results.counts, results.total)
        : emptyState('No results', 'Nothing was executed.'),
    ),
    card(
      'Results by project',
      summary.byProject.length > 0
        ? groupTable(summary.byProject, 'project')
        : emptyState('No projects', 'No project information was recorded.'),
    ),
    card(
      'Results by browser',
      summary.byBrowser.length > 0
        ? groupTable(summary.byBrowser, 'browser')
        : emptyState(
            'No browser data',
            'The runner reported no browser metadata for these results.',
          ),
    ),
  );

  const globalErrors = dataset.globalErrors ?? [];

  return h(
    'div',
    { class: 'rw-page' },
    pageHeader('Overview', subtitleParts.join(' · ')),
    globalErrors.length > 0
      ? card(
          `Run errors (${String(globalErrors.length)})`,
          h(
            'div',
            { class: 'rw-stack' },
            h(
              'p',
              { class: 'rw-muted' },
              'These errors happened outside individual tests (for example in global setup or a worker).',
            ),
            globalErrors.map((entry) => errorView(entry.error)),
          ),
          { className: 'rw-card-danger' },
        )
      : null,
    kpis,
    tiles,
    charts,
    card('Noteworthy results', noteworthy(index), {
      flush: true,
      actions: h('a', { class: 'rw-link rw-small', href: hrefFor(['tests']) }, 'All test cases →'),
    }),
  );
}
