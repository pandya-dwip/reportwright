import type { ErrorInfo } from '../../core/models/common.js';
import type { TestStep } from '../../core/models/test-step.js';
import { h } from '../scripts/dom.js';
import { formatDuration, formatLocation, STATUS_LABEL } from '../scripts/format.js';
import { chip } from './ui.js';

function stepRow(step: TestStep): HTMLElement {
  const location = formatLocation(step.location);
  return h(
    'span',
    { class: 'rw-step-row' },
    h('span', { class: `rw-step-dot rw-fill-${step.status}`, title: STATUS_LABEL[step.status] }),
    h(
      'span',
      { class: 'rw-step-title' },
      step.title,
      step.category !== undefined ? chip(step.category, 'muted') : null,
      location !== undefined ? h('span', { class: 'rw-step-location' }, location) : null,
    ),
    h('span', { class: 'rw-step-duration' }, formatDuration(step.durationMs)),
  );
}

/** One-line summary: the full error (expected/received, snippet, stack) is shown under Errors. */
function stepError(error: ErrorInfo): HTMLElement {
  const line = error.message.split('\n').find((text) => text.trim() !== '') ?? error.name;
  return h('p', { class: 'rw-step-error' }, h('code', null, line));
}

function stepNode(step: TestStep): HTMLElement {
  const children = step.steps ?? [];
  const failed = step.status === 'failed' || step.status === 'timedOut';
  if (children.length === 0) {
    return h(
      'li',
      { class: `rw-step${failed ? ' rw-step-failed' : ''}` },
      h('div', { class: 'rw-step-leaf' }, stepRow(step)),
      step.error !== undefined ? stepError(step.error) : null,
    );
  }
  // Child steps are rendered only when the step is expanded (failed steps open by default).
  const details = h(
    'details',
    { class: 'rw-step-details', open: failed },
    h('summary', null, stepRow(step)),
  );
  let built = false;
  const build = (): void => {
    if (built) {
      return;
    }
    built = true;
    details.appendChild(
      h(
        'div',
        { class: 'rw-step-children' },
        step.error !== undefined ? stepError(step.error) : null,
        stepsTree(children),
      ),
    );
  };
  details.addEventListener('toggle', () => {
    if (details.open) {
      build();
    }
  });
  if (failed) {
    build();
  }
  return h('li', { class: `rw-step${failed ? ' rw-step-failed' : ''}` }, details);
}

/** Nested step tree preserving the framework's hierarchy, categories, and timings. */
export function stepsTree(steps: readonly TestStep[]): HTMLElement {
  return h('ul', { class: 'rw-steps' }, steps.map(stepNode));
}
