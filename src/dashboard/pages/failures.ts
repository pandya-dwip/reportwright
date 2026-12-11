import type { TestResult } from '../../core/models/test-result.js';
import type { TestStep } from '../../core/models/test-step.js';
import { isFlakyResult } from '../../generator/summary.js';
import { errorView } from '../components/error-view.js';
import {
  cappedList,
  card,
  emptyState,
  lazyDetails,
  pageHeader,
  statCard,
  statusBadge,
} from '../components/ui.js';
import type { ReportIndex } from '../scripts/data.js';
import { h } from '../scripts/dom.js';
import { formatDuration, STATUS_LABEL } from '../scripts/format.js';
import { hrefFor } from '../scripts/router.js';

function failedSteps(steps: readonly TestStep[], trail: readonly string[] = []): string[] {
  const found: string[] = [];
  for (const step of steps) {
    const path = [...trail, step.title];
    if ((step.status === 'failed' || step.status === 'timedOut') && step.error !== undefined) {
      const deeper = failedSteps(step.steps ?? [], path);
      found.push(...(deeper.length > 0 ? deeper : [path.join(' › ')]));
    } else {
      found.push(...failedSteps(step.steps ?? [], path));
    }
  }
  return found;
}

function attemptTrail(result: TestResult): HTMLElement {
  return h(
    'span',
    {
      class: 'rw-attempt-trail',
      'aria-label': result.attempts
        .map(
          (attempt) => `Attempt ${String(attempt.attemptNumber)} ${STATUS_LABEL[attempt.status]}`,
        )
        .join(', '),
    },
    result.attempts.map((attempt) =>
      h('span', {
        class: `rw-trail-dot rw-fill-${attempt.status}`,
        title: `Attempt ${String(attempt.attemptNumber)} — ${STATUS_LABEL[attempt.status]}`,
      }),
    ),
  );
}

function failureItem(index: ReportIndex, result: TestResult): HTMLElement {
  const testCase = index.testCaseById.get(result.testCaseId)?.testCase;
  const lastFailing = [...result.attempts]
    .reverse()
    .find((attempt) => attempt.status !== 'passed' && attempt.status !== 'skipped');
  return h(
    'li',
    { class: 'rw-failure' },
    h(
      'div',
      { class: 'rw-failure-head' },
      h(
        'div',
        { class: 'rw-failure-title' },
        h(
          'a',
          {
            class: 'rw-link rw-strong',
            href: hrefFor(['test', result.testCaseId], {
              result: result.id,
              attempt: lastFailing?.attemptNumber,
            }),
          },
          testCase?.title ?? result.testCaseId,
        ),
        h('span', { class: 'rw-muted rw-small rw-mono' }, testCase?.relativeFilePath ?? ''),
      ),
      h(
        'div',
        { class: 'rw-inline' },
        result.projectName !== undefined
          ? h('span', { class: 'rw-chip' }, result.projectName)
          : null,
        attemptTrail(result),
        statusBadge(result.status),
        h('span', { class: 'rw-muted rw-small' }, formatDuration(result.durationMs)),
      ),
    ),
    lastFailing !== undefined
      ? lazyDetails(`Error details (attempt ${String(lastFailing.attemptNumber)})`, () => {
          const steps = failedSteps(lastFailing.steps ?? []);
          const errors = lastFailing.errors ?? [];
          return h(
            'div',
            { class: 'rw-stack' },
            steps.length > 0
              ? h(
                  'p',
                  { class: 'rw-small' },
                  h('span', { class: 'rw-muted' }, 'Failed step: '),
                  steps.join('; '),
                )
              : null,
            errors.length > 0
              ? errors.map((error) => errorView(error))
              : h('p', { class: 'rw-muted' }, 'No error details were recorded.'),
          );
        })
      : null,
  );
}

export function renderFailures(index: ReportIndex): HTMLElement {
  const { summary, failureGroups, dataset } = index.doc;
  const counts = summary.results.counts;
  const flaky = dataset.results.filter(isFlakyResult);
  const unexpectedPasses = dataset.results.filter(
    (result) => result.status === 'failed' && result.rawStatus === 'passed',
  );
  const totalFailing = counts.failed + counts.timedOut + counts.interrupted;
  const globalErrors = dataset.globalErrors ?? [];

  return h(
    'div',
    { class: 'rw-page' },
    pageHeader(
      'Failures & Analysis',
      totalFailing === 0
        ? 'No failing results in this run.'
        : `${String(totalFailing)} failing ${totalFailing === 1 ? 'result' : 'results'} in ${String(failureGroups.length)} ${failureGroups.length === 1 ? 'group' : 'groups'}`,
    ),
    h(
      'div',
      { class: 'rw-kpis' },
      statCard(
        'Failed',
        String(counts.failed),
        undefined,
        counts.failed > 0 ? 'danger' : undefined,
      ),
      statCard(
        'Timed out',
        String(counts.timedOut),
        undefined,
        counts.timedOut > 0 ? 'warning' : undefined,
      ),
      statCard('Interrupted', String(counts.interrupted)),
      statCard('Flaky', String(flaky.length), 'Passed after retry'),
      unexpectedPasses.length > 0
        ? statCard(
            'Unexpected passes',
            String(unexpectedPasses.length),
            'Expected to fail but passed',
          )
        : null,
    ),
    globalErrors.length > 0
      ? card(
          `Run errors (${String(globalErrors.length)})`,
          h(
            'div',
            { class: 'rw-stack' },
            globalErrors.map((entry) => errorView(entry.error)),
          ),
          { className: 'rw-card-danger' },
        )
      : null,
    failureGroups.length === 0
      ? card(
          undefined,
          emptyState(
            'No failures',
            'Every executed test passed, was skipped, or failed as expected.',
            undefined,
            'check',
          ),
        )
      : h(
          'div',
          { class: 'rw-stack' },
          h(
            'p',
            { class: 'rw-note' },
            'Failures are grouped when their error name and first message line match exactly. Groups show shared symptoms; they do not prove a shared root cause.',
          ),
          cappedList(
            h('div', { class: 'rw-stack' }),
            failureGroups,
            (group) => {
              const results = group.resultIds.flatMap((id) => index.resultById.get(id) ?? []);
              return card(
                h(
                  'span',
                  { class: 'rw-group-title' },
                  h('span', { class: 'rw-count' }, String(results.length)),
                  h('code', { class: 'rw-signature' }, group.signature),
                ),
                cappedList(h('ul', { class: 'rw-failure-list' }), results, (result) =>
                  failureItem(index, result),
                ),
                { flush: true },
              );
            },
            50,
          ),
        ),
    flaky.length > 0
      ? card(
          `Flaky results (${String(flaky.length)})`,
          h(
            'div',
            null,
            h(
              'p',
              { class: 'rw-note rw-note-inset' },
              'These results passed only after one or more failed attempts in this run. Earlier attempts and their evidence are kept.',
            ),
            cappedList(h('ul', { class: 'rw-failure-list' }), flaky, (result) =>
              failureItem(index, result),
            ),
          ),
          { flush: true },
        )
      : null,
  );
}
