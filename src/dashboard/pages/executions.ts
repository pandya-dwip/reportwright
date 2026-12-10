import type { TestExecution } from '../../core/models/test-execution.js';
import type { TestResult } from '../../core/models/test-result.js';
import { computeReportSummary } from '../../generator/summary.js';
import { statusBar } from '../components/charts.js';
import { errorView } from '../components/error-view.js';
import { card, emptyState, keyValues, pageHeader, statusBadge } from '../components/ui.js';
import type { ReportIndex } from '../scripts/data.js';
import { h } from '../scripts/dom.js';
import { formatDateTime, formatDuration } from '../scripts/format.js';
import { hrefFor } from '../scripts/router.js';

function environmentRows(execution: TestExecution): [string, string | undefined][] {
  const { operatingSystem: os, runtime, environment, metadata } = execution;
  return [
    [
      'Operating system',
      [os.name ?? os.platform, os.release, os.arch]
        .filter((part) => part !== undefined)
        .join(' · '),
    ],
    ['Runtime', `${runtime.name}${runtime.version !== undefined ? ` ${runtime.version}` : ''}`],
    ['Workers', metadata?.workers !== undefined ? String(metadata.workers) : undefined],
    ['Max retries', metadata?.maxRetries !== undefined ? String(metadata.maxRetries) : undefined],
    [
      'Shard',
      metadata?.shard !== undefined
        ? `${String(metadata.shard.current)} of ${String(metadata.shard.total)}`
        : undefined,
    ],
    ['CI', environment?.ci === true ? (environment.ciProvider ?? 'Yes') : undefined],
    ['Branch', environment?.branch],
    ['Commit', environment?.commitSha?.slice(0, 12)],
  ];
}

function projectTable(index: ReportIndex, results: readonly TestResult[]): HTMLElement {
  const summary = computeReportSummary({ ...index.doc.dataset, results }, {});
  if (summary.byProject.length === 0) {
    return emptyState('No results', 'This execution produced no test results.');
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
          h('th', null, 'Project'),
          h('th', null, 'Breakdown'),
          h('th', { class: 'rw-num' }, 'Total'),
          h('th', { class: 'rw-num' }, 'Passed'),
          h('th', { class: 'rw-num' }, 'Failed'),
          h('th', { class: 'rw-num' }, 'Timed out'),
          h('th', { class: 'rw-num' }, 'Skipped'),
          h('th', { class: 'rw-num' }, 'Flaky'),
          h('th', null, ''),
        ),
      ),
      h(
        'tbody',
        null,
        summary.byProject.map((group) =>
          h(
            'tr',
            null,
            h('td', { class: 'rw-strong' }, group.name),
            h('td', { class: 'rw-col-bar' }, statusBar(group.counts, group.total)),
            h('td', { class: 'rw-num' }, String(group.total)),
            h('td', { class: 'rw-num' }, String(group.counts.passed)),
            h('td', { class: 'rw-num' }, String(group.counts.failed)),
            h('td', { class: 'rw-num' }, String(group.counts.timedOut)),
            h('td', { class: 'rw-num' }, String(group.counts.skipped)),
            h('td', { class: 'rw-num' }, String(group.flaky)),
            h(
              'td',
              { class: 'rw-num' },
              h(
                'a',
                {
                  class: 'rw-link rw-small',
                  href: hrefFor(['tests'], {
                    project: group.name === '(no project)' ? undefined : group.name,
                    status: 'all',
                  }),
                },
                'View tests →',
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

export function renderExecutions(index: ReportIndex): HTMLElement {
  const { dataset } = index.doc;
  const globalErrors = dataset.globalErrors ?? [];
  return h(
    'div',
    { class: 'rw-page' },
    pageHeader(
      'Test Executions',
      dataset.executions.length === 1
        ? 'This report covers a single test run.'
        : `${String(dataset.executions.length)} test runs`,
    ),
    dataset.executions.length === 0
      ? emptyState('No executions', 'The report contains no execution records.')
      : null,
    dataset.executions.map((execution) => {
      const resultIds = new Set(execution.resultIds);
      const results = dataset.results.filter((result) => resultIds.has(result.id));
      const summary = computeReportSummary({ ...dataset, executions: [execution], results }, {});
      const browsers =
        execution.browsers ?? (execution.browser !== undefined ? [execution.browser] : []);
      return h(
        'div',
        { class: 'rw-stack' },
        card(
          h(
            'span',
            { class: 'rw-inline' },
            'Execution',
            h('code', { class: 'rw-code-inline' }, execution.id),
          ),
          h(
            'div',
            { class: 'rw-grid-2' },
            keyValues([
              [
                'Status',
                summary.overallStatus === 'empty'
                  ? 'No results'
                  : statusBadge(
                      summary.overallStatus === 'interrupted'
                        ? 'interrupted'
                        : summary.overallStatus,
                    ),
              ],
              ['Project', execution.projectName],
              [
                'Projects',
                execution.projects !== undefined && execution.projects.length > 0
                  ? execution.projects.join(', ')
                  : undefined,
              ],
              [
                'Framework',
                `${execution.framework.name}${execution.framework.version !== undefined ? ` ${execution.framework.version}` : ''}`,
              ],
              ['Started', formatDateTime(execution.startedAt)],
              [
                'Finished',
                execution.finishedAt !== undefined
                  ? formatDateTime(execution.finishedAt)
                  : undefined,
              ],
              [
                'Duration',
                execution.durationMs !== undefined
                  ? formatDuration(execution.durationMs)
                  : undefined,
              ],
              [
                'Results',
                `${String(results.length)} (${String(summary.results.counts.passed)} passed, ${String(summary.results.counts.failed + summary.results.counts.timedOut)} failed)`,
              ],
            ]),
            keyValues([
              [
                'Browsers',
                browsers.length > 0
                  ? browsers
                      .map((browser) =>
                        [browser.name, browser.channel]
                          .filter((part) => part !== undefined)
                          .join(' '),
                      )
                      .join(', ')
                  : undefined,
              ],
              ...environmentRows(execution),
            ]),
          ),
        ),
        card('Results by project', projectTable(index, results), { flush: true }),
      );
    }),
    globalErrors.length > 0
      ? card(
          `Run errors (${String(globalErrors.length)})`,
          h(
            'div',
            { class: 'rw-stack' },
            globalErrors.map((entry) =>
              h(
                'div',
                null,
                entry.projectName !== undefined
                  ? h('p', { class: 'rw-muted rw-small' }, `Project: ${entry.projectName}`)
                  : null,
                errorView(entry.error),
              ),
            ),
          ),
          { className: 'rw-card-danger' },
        )
      : null,
  );
}
