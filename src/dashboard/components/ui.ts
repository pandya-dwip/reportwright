import type { TestStatus } from '../../core/models/common.js';
import { append, h, type Child } from '../scripts/dom.js';
import { STATUS_LABEL } from '../scripts/format.js';
import { icon, type IconName } from './icons.js';

export function statusBadge(status: TestStatus | 'notExecuted'): HTMLElement {
  const label = status === 'notExecuted' ? 'Not executed' : STATUS_LABEL[status];
  return h('span', { class: `rw-badge rw-status-${status}` }, label);
}

export function flakyBadge(): HTMLElement {
  return h(
    'span',
    { class: 'rw-badge rw-badge-flaky', title: 'Passed only after a retry' },
    'Flaky',
  );
}

export function chip(text: string, variant?: 'tag' | 'muted' | 'mono'): HTMLElement {
  return h('span', { class: `rw-chip${variant !== undefined ? ` rw-chip-${variant}` : ''}` }, text);
}

export function pageHeader(title: string, subtitle?: Child, actions?: Child): HTMLElement {
  return h(
    'header',
    { class: 'rw-page-header' },
    h(
      'div',
      null,
      h('h1', { class: 'rw-page-title' }, title),
      subtitle !== undefined ? h('p', { class: 'rw-page-subtitle' }, subtitle) : null,
    ),
    actions !== undefined ? h('div', { class: 'rw-page-actions' }, actions) : null,
  );
}

export function card(
  title: Child | undefined,
  body: Child,
  options: { readonly actions?: Child; readonly className?: string; readonly flush?: boolean } = {},
): HTMLElement {
  return h(
    'section',
    { class: `rw-card${options.className !== undefined ? ` ${options.className}` : ''}` },
    title !== undefined
      ? h(
          'div',
          { class: 'rw-card-header' },
          h('h2', { class: 'rw-card-title' }, title),
          options.actions ?? null,
        )
      : null,
    h(
      'div',
      { class: options.flush === true ? 'rw-card-body rw-card-body-flush' : 'rw-card-body' },
      body,
    ),
  );
}

export function emptyState(
  title: string,
  message: string,
  action?: Child,
  iconName: IconName = 'inbox',
): HTMLElement {
  return h(
    'div',
    { class: 'rw-empty' },
    h('div', { class: 'rw-empty-icon' }, icon(iconName, 22)),
    h('p', { class: 'rw-empty-title' }, title),
    h('p', { class: 'rw-empty-text' }, message),
    action ?? null,
  );
}

export function statCard(label: string, value: string, sub?: Child, tone?: string): HTMLElement {
  return h(
    'div',
    { class: `rw-card rw-stat${tone !== undefined ? ` rw-stat-${tone}` : ''}` },
    h('p', { class: 'rw-stat-label' }, label),
    h('p', { class: 'rw-stat-value' }, value),
    sub !== undefined ? h('p', { class: 'rw-stat-sub' }, sub) : null,
  );
}

/** Definition list; rows with `undefined` values are omitted rather than shown as blanks. */
export function keyValues(rows: readonly (readonly [string, Child | undefined])[]): HTMLElement {
  return h(
    'dl',
    { class: 'rw-kv' },
    rows
      .filter((row) => row[1] !== undefined && row[1] !== '')
      .map(([key, value]) =>
        h('div', { class: 'rw-kv-row' }, h('dt', null, key), h('dd', null, value)),
      ),
  );
}

export function pagination(
  total: number,
  page: number,
  pageSize: number,
  onChange: (page: number) => void,
): HTMLElement | null {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) {
    return null;
  }
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
  return h(
    'nav',
    { class: 'rw-pagination', 'aria-label': 'Pagination' },
    h(
      'span',
      { class: 'rw-muted' },
      `${start.toLocaleString()}–${end.toLocaleString()} of ${total.toLocaleString()}`,
    ),
    h(
      'div',
      { class: 'rw-pagination-buttons' },
      h(
        'button',
        {
          class: 'rw-btn',
          type: 'button',
          disabled: page <= 1,
          onClick: () => {
            onChange(page - 1);
          },
        },
        'Previous',
      ),
      h('span', { class: 'rw-muted' }, `Page ${String(page)} of ${String(pages)}`),
      h(
        'button',
        {
          class: 'rw-btn',
          type: 'button',
          disabled: page >= pages,
          onClick: () => {
            onChange(page + 1);
          },
        },
        'Next',
      ),
    ),
  );
}

export function select(
  label: string,
  value: string,
  options: readonly (readonly [string, string])[],
  onChange: (value: string) => void,
): HTMLElement {
  const control = h(
    'select',
    {
      class: 'rw-select',
      'aria-label': label,
      onChange: (event) => {
        onChange((event.target as HTMLSelectElement).value);
      },
    },
    options.map(([optionValue, text]) =>
      h('option', { value: optionValue, selected: optionValue === value }, text),
    ),
  );
  return control;
}

/** Native disclosure whose content is built only when first opened. */
export function lazyDetails(
  summary: Child,
  build: () => Child,
  className = 'rw-details',
): HTMLDetailsElement {
  const details = h('details', { class: className }, h('summary', null, summary));
  let built = false;
  details.addEventListener('toggle', () => {
    if (details.open && !built) {
      built = true;
      const body = h('div', { class: 'rw-details-body' }, build());
      details.appendChild(body);
    }
  });
  return details;
}

/**
 * Renders `step` items at a time into `container`, behind a "Show more" button, so pages with
 * thousands of entries stay fast to open.
 */
export function cappedList<T>(
  container: HTMLElement,
  items: readonly T[],
  render: (item: T) => HTMLElement,
  step = 100,
): HTMLElement {
  const wrapper = h('div', null, container);
  let shown = 0;
  const more = h('button', { class: 'rw-btn rw-btn-small rw-show-more', type: 'button' });
  const showNext = (): void => {
    append(container, items.slice(shown, shown + step).map(render));
    shown = Math.min(items.length, shown + step);
    const remaining = items.length - shown;
    if (remaining > 0) {
      more.textContent = `Show ${String(Math.min(step, remaining))} more (${String(remaining)} remaining)`;
    } else {
      more.remove();
    }
  };
  more.addEventListener('click', showNext);
  wrapper.appendChild(more);
  showNext();
  return wrapper;
}
