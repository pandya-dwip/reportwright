import { assetBadge, assetStatusLabel, attachmentPreview } from '../components/attachment-view.js';
import { chip, emptyState, pageHeader, pagination, select } from '../components/ui.js';
import type { AttachmentEntry, ReportIndex } from '../scripts/data.js';
import { h } from '../scripts/dom.js';
import { formatBytes } from '../scripts/format.js';
import { hrefFor, replaceQuery, type Route } from '../scripts/router.js';

const PAGE_SIZE = 40;

function attachmentRow(entry: AttachmentEntry): HTMLElement[] {
  const { attachment, asset, result, attempt, testCase } = entry;
  const previewRow = h('tr', { class: 'rw-preview-row', hidden: true });
  let built = false;
  const toggle = h(
    'button',
    {
      type: 'button',
      class: 'rw-btn rw-btn-small',
      'aria-expanded': 'false',
      onClick: () => {
        const open = previewRow.hidden;
        previewRow.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        toggle.textContent = open ? 'Hide' : 'Preview';
        if (open && !built) {
          built = true;
          previewRow.appendChild(h('td', { colspan: 7 }, attachmentPreview(attachment, asset)));
        }
      },
    },
    'Preview',
  );
  return [
    h(
      'tr',
      null,
      h(
        'td',
        null,
        h('span', { class: 'rw-strong' }, attachment.name),
        h('div', { class: 'rw-muted rw-small' }, attachment.contentType),
      ),
      h('td', null, chip(attachment.type, 'muted')),
      h('td', { class: 'rw-num' }, formatBytes(attachment.sizeBytes)),
      h(
        'td',
        null,
        h(
          'a',
          {
            class: 'rw-link',
            href: hrefFor(['test', result.testCaseId], {
              result: result.id,
              attempt: attempt.attemptNumber,
            }),
          },
          testCase?.title ?? result.testCaseId,
        ),
        h(
          'div',
          { class: 'rw-muted rw-small' },
          `${result.projectName !== undefined ? `${result.projectName} · ` : ''}Attempt ${String(attempt.attemptNumber)}`,
        ),
      ),
      h('td', null, assetBadge(asset.status)),
      h('td', { class: 'rw-num' }, toggle),
    ),
    previewRow,
  ];
}

export function renderAttachments(index: ReportIndex, route: Route): HTMLElement {
  const filters = {
    q: route.query.get('q') ?? '',
    type: route.query.get('type') ?? '',
    availability: route.query.get('availability') ?? '',
    page: Math.max(1, Number.parseInt(route.query.get('page') ?? '1', 10) || 1),
  };
  const types = [...new Set(index.attachments.map((entry) => entry.attachment.type))].sort();
  const statuses = [...new Set(index.attachments.map((entry) => entry.asset.status))].sort();
  const host = h('div');
  const count = h('span');

  const update = (resetPage: boolean): void => {
    if (resetPage) {
      filters.page = 1;
    }
    replaceQuery(['attachments'], {
      ...filters,
      page: filters.page > 1 ? filters.page : undefined,
    });
    const needle = filters.q.trim().toLowerCase();
    const matches = index.attachments.filter(
      (entry) =>
        (needle === '' ||
          `${entry.attachment.name}\n${entry.testCase?.title ?? ''}`
            .toLowerCase()
            .includes(needle)) &&
        (filters.type === '' || entry.attachment.type === filters.type) &&
        (filters.availability === '' || entry.asset.status === filters.availability),
    );
    count.textContent = `${matches.length.toLocaleString()} of ${index.attachments.length.toLocaleString()} attachments`;
    if (matches.length === 0) {
      host.replaceChildren(
        index.attachments.length === 0
          ? emptyState(
              'No attachments',
              'No test in this run recorded attachments such as screenshots, videos, or traces.',
            )
          : emptyState(
              'No matching attachments',
              'Try a different search or filter.',
              undefined,
              'search',
            ),
      );
      return;
    }
    const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
    filters.page = Math.min(filters.page, pages);
    host.replaceChildren(
      h(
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
              h('th', null, 'Attachment'),
              h('th', null, 'Category'),
              h('th', { class: 'rw-num' }, 'Size'),
              h('th', null, 'Test'),
              h('th', null, 'Availability'),
              h('th', null, ''),
            ),
          ),
          h(
            'tbody',
            null,
            matches
              .slice((filters.page - 1) * PAGE_SIZE, filters.page * PAGE_SIZE)
              .flatMap(attachmentRow),
          ),
        ),
      ),
      pagination(matches.length, filters.page, PAGE_SIZE, (page) => {
        filters.page = page;
        update(false);
      }) ?? '',
    );
  };

  const toolbar = h(
    'div',
    { class: 'rw-toolbar' },
    h('input', {
      class: 'rw-input rw-search',
      type: 'search',
      placeholder: 'Search by attachment or test name',
      'aria-label': 'Search attachments',
      value: filters.q,
      onInput: (event) => {
        filters.q = (event.target as HTMLInputElement).value;
        update(true);
      },
    }),
    select(
      'Filter by category',
      filters.type,
      [['', 'All categories'], ...types.map((type): [string, string] => [type, type])],
      (value) => {
        filters.type = value;
        update(true);
      },
    ),
    select(
      'Filter by availability',
      filters.availability,
      [
        ['', 'Any availability'],
        ...statuses.map((status): [string, string] => [status, assetStatusLabel(status)]),
      ],
      (value) => {
        filters.availability = value;
        update(true);
      },
    ),
  );

  update(false);
  return h(
    'div',
    { class: 'rw-page' },
    pageHeader('Attachments', count),
    h('section', { class: 'rw-card' }, toolbar, host),
  );
}
