import type { TestAttempt } from '../../core/models/test-attempt.js';
import type { TestResult } from '../../core/models/test-result.js';
import { isFlakyResult } from '../../generator/summary.js';
import { assetFor, type ReportIndex } from '../scripts/data.js';
import { h } from '../scripts/dom.js';
import { formatDateTime, formatDuration, STATUS_LABEL } from '../scripts/format.js';
import { attachmentCard } from './attachment-view.js';
import { errorView } from './error-view.js';
import { stepsTree } from './steps.js';
import { flakyBadge, keyValues, statusBadge } from './ui.js';

interface Annotation {
  readonly type: string;
  readonly description?: string;
}

/** `metadata.annotations` written by adapters (Playwright annotations, pytest skip reasons and properties). */
function annotationsOf(attempt: TestAttempt): Annotation[] {
  const value = attempt.metadata?.annotations;
  return Array.isArray(value)
    ? value.filter(
        (item): item is Annotation =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as Annotation).type === 'string' &&
          ((item as Annotation).description === undefined ||
            typeof (item as Annotation).description === 'string'),
      )
    : [];
}

function attemptDetail(index: ReportIndex, attempt: TestAttempt): HTMLElement {
  const annotations = annotationsOf(attempt);
  const errors = attempt.errors ?? [];
  const steps = attempt.steps ?? [];
  const attachments = attempt.attachments ?? [];
  const rawStatus =
    attempt.rawStatus !== undefined && attempt.rawStatus !== attempt.status
      ? attempt.rawStatus
      : undefined;
  return h(
    'div',
    { class: 'rw-attempt-detail' },
    keyValues([
      ['Status', statusBadge(attempt.status)],
      ['Framework status', rawStatus],
      ['Duration', formatDuration(attempt.durationMs)],
      ['Started', formatDateTime(attempt.startedAt)],
      ['Worker', attempt.workerIndex !== undefined ? String(attempt.workerIndex) : undefined],
    ]),
    annotations.length > 0
      ? h(
          'section',
          { class: 'rw-section' },
          h('h3', { class: 'rw-section-title' }, 'Annotations'),
          keyValues(
            annotations.map(
              (annotation) => [annotation.type, annotation.description ?? '—'] as const,
            ),
          ),
        )
      : null,
    errors.length > 0
      ? h(
          'section',
          { class: 'rw-section' },
          h('h3', { class: 'rw-section-title' }, `Errors (${String(errors.length)})`),
          errors.map((error) => errorView(error)),
        )
      : null,
    steps.length > 0
      ? h(
          'section',
          { class: 'rw-section' },
          h('h3', { class: 'rw-section-title' }, 'Steps'),
          stepsTree(steps),
        )
      : null,
    attachments.length > 0
      ? h(
          'section',
          { class: 'rw-section' },
          h('h3', { class: 'rw-section-title' }, `Attachments (${String(attachments.length)})`),
          h(
            'div',
            { class: 'rw-attachment-grid' },
            attachments.map((attachment) =>
              attachmentCard(attachment, assetFor(index, attachment.id)),
            ),
          ),
        )
      : null,
    errors.length === 0 && steps.length === 0 && attachments.length === 0
      ? h(
          'p',
          { class: 'rw-muted' },
          'No errors, steps, or attachments were recorded for this attempt.',
        )
      : null,
  );
}

/**
 * One result (one project/browser run of a test): summary plus a selectable attempt history.
 * Attempt details are built only when selected.
 */
export function resultPanel(
  index: ReportIndex,
  result: TestResult,
  initialAttempt?: number,
): HTMLElement {
  const attempts = result.attempts;
  const detailHost = h('div', { class: 'rw-attempt-host' });
  const buttons: HTMLButtonElement[] = [];

  const select = (position: number): void => {
    const attempt = attempts[position];
    if (attempt === undefined) {
      return;
    }
    buttons.forEach((button, buttonIndex) => {
      button.setAttribute('aria-pressed', String(buttonIndex === position));
    });
    detailHost.replaceChildren(attemptDetail(index, attempt));
  };

  const timeline = h(
    'div',
    { class: 'rw-attempts', role: 'group', 'aria-label': 'Attempts' },
    attempts.map((attempt, position) => {
      const button = h(
        'button',
        {
          type: 'button',
          class: `rw-attempt rw-attempt-${attempt.status}`,
          'aria-pressed': 'false',
          onClick: () => {
            select(position);
          },
        },
        h('span', { class: 'rw-attempt-name' }, `Attempt ${String(attempt.attemptNumber)}`),
        h(
          'span',
          { class: 'rw-attempt-status' },
          h('span', { class: `rw-legend-dot rw-fill-${attempt.status}` }),
          STATUS_LABEL[attempt.status],
        ),
        h('span', { class: 'rw-attempt-duration' }, formatDuration(attempt.durationMs)),
      );
      buttons.push(button);
      return [
        position > 0 ? h('span', { class: 'rw-attempt-arrow', 'aria-hidden': 'true' }, '→') : null,
        button,
      ];
    }),
  );

  const defaultPosition =
    initialAttempt !== undefined
      ? Math.max(
          0,
          attempts.findIndex((attempt) => attempt.attemptNumber === initialAttempt),
        )
      : attempts.length - 1;
  if (attempts.length > 0) {
    select(defaultPosition);
  }

  const browser = result.browser;
  return h(
    'div',
    { class: 'rw-result' },
    h(
      'div',
      { class: 'rw-result-summary' },
      h(
        'div',
        { class: 'rw-inline' },
        statusBadge(result.status),
        isFlakyResult(result) ? flakyBadge() : null,
      ),
      keyValues([
        ['Project', result.projectName],
        [
          'Browser',
          browser !== undefined
            ? [
                browser.name,
                browser.channel,
                browser.version,
                browser.headless === true ? 'headless' : undefined,
              ]
                .filter((part) => part !== undefined)
                .join(' · ')
            : undefined,
        ],
        ['Duration', formatDuration(result.durationMs)],
        [
          'Attempts',
          `${String(attempts.length)}${result.retryCount > 0 ? ` (${String(result.retryCount)} ${result.retryCount === 1 ? 'retry' : 'retries'})` : ''}`,
        ],
        ['Started', formatDateTime(result.startedAt)],
      ]),
    ),
    attempts.length > 1 ? h('h3', { class: 'rw-section-title' }, 'Attempt history') : null,
    attempts.length > 1 ? timeline : null,
    attempts.length > 0 ? detailHost : h('p', { class: 'rw-muted' }, 'No attempts were recorded.'),
  );
}
