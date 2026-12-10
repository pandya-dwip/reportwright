import {
  chip,
  emptyState,
  flakyBadge,
  pageHeader,
  pagination,
  select,
  statusBadge,
} from '../components/ui.js';
import type { ReportIndex, TestCaseEntry } from '../scripts/data.js';
import { h } from '../scripts/dom.js';
import { formatDuration, severityRank, STATUS_LABEL } from '../scripts/format.js';
import { hrefFor, replaceQuery, type Route } from '../scripts/router.js';

const PAGE_SIZE = 50;

interface Filters {
  q: string;
  status: string;
  project: string;
  browser: string;
  tag: string;
  discovery: string;
  language: string;
  framework: string;
  sort: string;
  page: number;
}

function readFilters(route: Route, defaultStatus: string): Filters {
  const query = route.query;
  const page = Number.parseInt(query.get('page') ?? '1', 10);
  const status = query.get('status') ?? defaultStatus;
  return {
    q: query.get('q') ?? '',
    // `all` explicitly disables the default status filter.
    status: status === 'all' ? '' : status,
    project: query.get('project') ?? '',
    browser: query.get('browser') ?? '',
    tag: query.get('tag') ?? '',
    discovery: query.get('discovery') ?? '',
    language: query.get('language') ?? '',
    framework: query.get('framework') ?? '',
    sort: query.get('sort') ?? 'file',
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

function matchesStatus(entry: TestCaseEntry, status: string): boolean {
  switch (status) {
    case '':
      return true;
    case 'notPassed':
      return entry.results.some((result) => result.status !== 'passed');
    case 'flaky':
      return entry.flaky;
    case 'notExecuted':
      return entry.results.length === 0;
    default:
      return entry.results.some((result) => result.status === status);
  }
}

function matchesDiscovery(entry: TestCaseEntry, value: string): boolean {
  switch (value) {
    case 'discovered':
      return entry.discovered;
    case 'executed':
      return entry.results.length > 0;
    case 'unexecuted':
      return entry.results.length === 0;
    case 'notDiscovered':
      return !entry.discovered && entry.results.length > 0;
    default:
      return true;
  }
}

function applyFilters(entries: readonly TestCaseEntry[], filters: Filters): TestCaseEntry[] {
  const needle = filters.q.trim().toLowerCase();
  const filtered = entries.filter(
    (entry) =>
      (needle.length === 0 || entry.searchText.includes(needle)) &&
      matchesStatus(entry, filters.status) &&
      (filters.project === '' || entry.projects.has(filters.project)) &&
      (filters.browser === '' || entry.browsers.has(filters.browser)) &&
      (filters.tag === '' || entry.testCase.tags.includes(filters.tag)) &&
      matchesDiscovery(entry, filters.discovery) &&
      (filters.language === '' || entry.testCase.language === filters.language) &&
      (filters.framework === '' || entry.testCase.framework === filters.framework),
  );
  const byFile = (a: TestCaseEntry, b: TestCaseEntry): number =>
    (a.testCase.relativeFilePath ?? '').localeCompare(b.testCase.relativeFilePath ?? '') ||
    (a.testCase.sourceLocation?.line ?? 0) - (b.testCase.sourceLocation?.line ?? 0) ||
    a.testCase.fullTitle.localeCompare(b.testCase.fullTitle);
  const rank = (entry: TestCaseEntry): number =>
    entry.worstStatus === undefined ? 99 : severityRank(entry.worstStatus);
  const comparators: Record<string, (a: TestCaseEntry, b: TestCaseEntry) => number> = {
    file: byFile,
    title: (a, b) => a.testCase.title.localeCompare(b.testCase.title) || byFile(a, b),
    duration: (a, b) => b.durationMs - a.durationMs || byFile(a, b),
    status: (a, b) => rank(a) - rank(b) || byFile(a, b),
  };
  return filtered.sort(comparators[filters.sort] ?? byFile);
}

function modifierChips(entry: TestCaseEntry): HTMLElement | null {
  const modifiers = entry.testCase.discovery?.metadata?.modifiers;
  return Array.isArray(modifiers) && modifiers.length > 0
    ? h(
        'div',
        { class: 'rw-tags' },
        modifiers.map((modifier) => chip(String(modifier), 'muted')),
      )
    : null;
}

function row(entry: TestCaseEntry, discoveryRan: boolean): HTMLElement {
  const { testCase } = entry;
  const location = testCase.relativeFilePath ?? testCase.filePath ?? '';
  const line = testCase.sourceLocation?.line;
  return h(
    'tr',
    null,
    h(
      'td',
      { class: 'rw-col-test' },
      h('a', { class: 'rw-link rw-strong', href: hrefFor(['test', testCase.id]) }, testCase.title),
      testCase.suiteHierarchy.length > 0
        ? h('div', { class: 'rw-muted rw-small' }, testCase.suiteHierarchy.join(' › '))
        : null,
      h(
        'div',
        { class: 'rw-muted rw-small rw-mono' },
        `${location}${line !== undefined ? `:${String(line)}` : ''}`,
      ),
      testCase.tags.length > 0
        ? h(
            'div',
            { class: 'rw-tags' },
            testCase.tags.map((tag) => h('span', { class: 'rw-chip rw-chip-tag' }, tag)),
          )
        : null,
    ),
    h(
      'td',
      null,
      entry.results.length === 0
        ? h(
            'div',
            { class: 'rw-stack-tight' },
            h(
              'div',
              { class: 'rw-inline' },
              statusBadge('notExecuted'),
              entry.discovered ? chip('Discovered', 'muted') : null,
            ),
            modifierChips(entry),
          )
        : h(
            'div',
            { class: 'rw-result-pills' },
            entry.results.map((result) =>
              h(
                'a',
                {
                  class: `rw-result-pill rw-pill-${result.status}`,
                  href: hrefFor(['test', testCase.id], { result: result.id }),
                  title: `${result.projectName ?? 'Result'}: ${STATUS_LABEL[result.status]}${result.retryCount > 0 ? ` after ${String(result.retryCount)} ${result.retryCount === 1 ? 'retry' : 'retries'}` : ''}`,
                },
                h('span', { class: `rw-legend-dot rw-fill-${result.status}` }),
                result.projectName ?? STATUS_LABEL[result.status],
                result.retryCount > 0
                  ? h('span', { class: 'rw-pill-retry' }, `${String(result.attempts.length)} tries`)
                  : null,
              ),
            ),
            entry.flaky ? flakyBadge() : null,
            discoveryRan && !entry.discovered
              ? h(
                  'span',
                  {
                    class: 'rw-chip rw-chip-muted',
                    title:
                      'Executed, but not found by static discovery (for example, a title built at runtime).',
                  },
                  'Not discovered',
                )
              : null,
          ),
    ),
    h('td', { class: 'rw-num' }, entry.results.length > 0 ? formatDuration(entry.durationMs) : '—'),
  );
}

export function renderTests(index: ReportIndex, route: Route): HTMLElement {
  const defaultStatus = index.doc.settings.includePassedTests ? '' : 'notPassed';
  const discoveryRan = index.doc.dataset.discovery !== undefined;
  const filters = readFilters(route, defaultStatus);
  const listHost = h('div');
  const countLabel = h('span');

  const update = (resetPage: boolean): void => {
    if (resetPage) {
      filters.page = 1;
    }
    replaceQuery(['tests'], {
      q: filters.q,
      status:
        filters.status === defaultStatus
          ? undefined
          : filters.status === ''
            ? 'all'
            : filters.status,
      project: filters.project,
      browser: filters.browser,
      tag: filters.tag,
      discovery: filters.discovery,
      language: filters.language,
      framework: filters.framework,
      sort: filters.sort === 'file' ? undefined : filters.sort,
      page: filters.page > 1 ? filters.page : undefined,
    });
    const matches = applyFilters(index.testCases, filters);
    const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
    filters.page = Math.min(filters.page, pages);
    const visible = matches.slice((filters.page - 1) * PAGE_SIZE, filters.page * PAGE_SIZE);
    countLabel.textContent = `${matches.length.toLocaleString()} of ${index.testCases.length.toLocaleString()} test cases`;

    if (matches.length === 0) {
      listHost.replaceChildren(
        emptyState(
          index.testCases.length === 0 ? 'No test cases' : 'No matching test cases',
          index.testCases.length === 0
            ? 'This report does not contain any test cases.'
            : 'Try a different search or clear the filters.',
          index.testCases.length === 0
            ? undefined
            : h(
                'a',
                { class: 'rw-btn', href: hrefFor(['tests'], { status: 'all' }) },
                'Clear filters',
              ),
          'search',
        ),
      );
      return;
    }
    listHost.replaceChildren(
      h(
        'div',
        { class: 'rw-table-wrap' },
        h(
          'table',
          { class: 'rw-table rw-table-tests' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', null, 'Test case'),
              h('th', null, 'Results by project'),
              h('th', { class: 'rw-num' }, 'Duration'),
            ),
          ),
          h(
            'tbody',
            null,
            visible.map((entry) => row(entry, discoveryRan)),
          ),
        ),
      ),
      pagination(matches.length, filters.page, PAGE_SIZE, (page) => {
        filters.page = page;
        update(false);
        listHost.scrollIntoView({ block: 'start' });
      }) ?? '',
    );
  };

  const statusOptions: [string, string][] = [
    ['all', 'All statuses'],
    ['notPassed', 'Not passed'],
    ...(['passed', 'failed', 'timedOut', 'interrupted', 'skipped', 'expectedFailure'] as const).map(
      (status): [string, string] => [status, STATUS_LABEL[status]],
    ),
    ['flaky', 'Flaky'],
    ['notExecuted', 'Not executed'],
  ];
  const search = h('input', {
    class: 'rw-input rw-search',
    type: 'search',
    placeholder: 'Search by test name or file path',
    'aria-label': 'Search test cases',
    value: filters.q,
    onInput: (event) => {
      filters.q = (event.target as HTMLInputElement).value;
      update(true);
    },
  });

  const toolbar = h(
    'div',
    { class: 'rw-toolbar' },
    search,
    select(
      'Filter by status',
      filters.status === '' ? 'all' : filters.status,
      statusOptions,
      (value) => {
        filters.status = value === 'all' ? '' : value;
        update(true);
      },
    ),
    index.projects.length > 0
      ? select(
          'Filter by project',
          filters.project,
          [['', 'All projects'], ...index.projects.map((name): [string, string] => [name, name])],
          (value) => {
            filters.project = value;
            update(true);
          },
        )
      : null,
    index.browsers.length > 0
      ? select(
          'Filter by browser',
          filters.browser,
          [['', 'All browsers'], ...index.browsers.map((name): [string, string] => [name, name])],
          (value) => {
            filters.browser = value;
            update(true);
          },
        )
      : null,
    index.tags.length > 0
      ? select(
          'Filter by tag',
          filters.tag,
          [['', 'All tags'], ...index.tags.map((name): [string, string] => [name, name])],
          (value) => {
            filters.tag = value;
            update(true);
          },
        )
      : null,
    select(
      'Filter by discovery',
      filters.discovery,
      [
        ['', 'All tests'],
        ...(discoveryRan ? [['discovered', 'Discovered in source'] as const] : []),
        ['executed', 'Executed'],
        ['unexecuted', 'Not executed'],
        ...(discoveryRan ? [['notDiscovered', 'Executed, not discovered'] as const] : []),
      ],
      (value) => {
        filters.discovery = value;
        update(true);
      },
    ),
    index.languages.length > 1
      ? select(
          'Filter by language',
          filters.language,
          [['', 'All languages'], ...index.languages.map((name): [string, string] => [name, name])],
          (value) => {
            filters.language = value;
            update(true);
          },
        )
      : null,
    index.frameworks.length > 1
      ? select(
          'Filter by framework',
          filters.framework,
          [
            ['', 'All frameworks'],
            ...index.frameworks.map((name): [string, string] => [name, name]),
          ],
          (value) => {
            filters.framework = value;
            update(true);
          },
        )
      : null,
    select(
      'Sort test cases',
      filters.sort,
      [
        ['file', 'Sort: file & line'],
        ['title', 'Sort: title'],
        ['status', 'Sort: status (worst first)'],
        ['duration', 'Sort: duration (slowest first)'],
      ],
      (value) => {
        filters.sort = value;
        update(true);
      },
    ),
  );

  update(false);
  return h(
    'div',
    { class: 'rw-page' },
    pageHeader('Test Cases', countLabel),
    h('section', { class: 'rw-card' }, toolbar, listHost),
  );
}
