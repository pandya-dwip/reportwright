import { resultPanel } from '../components/result-view.js';
import { card, chip, emptyState, keyValues, pageHeader } from '../components/ui.js';
import type { ReportIndex } from '../scripts/data.js';
import { h } from '../scripts/dom.js';
import { formatDateTime, formatLocation, STATUS_LABEL } from '../scripts/format.js';
import { hrefFor, type Route } from '../scripts/router.js';

function discoveryLabel(source: string | undefined, discoveryRan: boolean): string | undefined {
  switch (source) {
    case 'static':
      return 'Found in source by static discovery; not executed in this report';
    case 'hybrid':
      return 'Found in source by static discovery and executed';
    default:
      return discoveryRan ? 'Executed, but not found by static discovery' : undefined;
  }
}

/** Detail view of one logical test case with each project's result shown separately. */
export function renderTestDetail(index: ReportIndex, route: Route): HTMLElement {
  const id = route.path[1] ?? '';
  const entry = index.testCaseById.get(id);
  if (entry === undefined) {
    return h(
      'div',
      { class: 'rw-page' },
      emptyState(
        'Test case not found',
        'The link may be out of date.',
        h('a', { class: 'rw-btn', href: hrefFor(['tests']) }, 'Back to test cases'),
        'search',
      ),
    );
  }
  const { testCase, results } = entry;
  const file = testCase.relativeFilePath ?? testCase.filePath;
  const discoveryRan = index.doc.dataset.discovery !== undefined;
  const discovery = testCase.discovery;
  const rawModifiers = discovery?.metadata?.modifiers;
  const modifiers = Array.isArray(rawModifiers) ? rawModifiers.map(String) : [];
  const requestedResultId = route.query.get('result');
  const attemptParam = Number.parseInt(route.query.get('attempt') ?? '', 10);
  const initialAttempt = Number.isFinite(attemptParam) ? attemptParam : undefined;

  const resultHost = h('div', { class: 'rw-result-host' });
  const tabs: HTMLButtonElement[] = [];
  const show = (position: number): void => {
    const result = results[position];
    if (result === undefined) {
      return;
    }
    tabs.forEach((tab, tabIndex) => {
      tab.setAttribute('aria-selected', String(tabIndex === position));
      tab.tabIndex = tabIndex === position ? 0 : -1;
    });
    resultHost.replaceChildren(
      resultPanel(index, result, result.id === requestedResultId ? initialAttempt : undefined),
    );
  };

  const tabList =
    results.length > 1
      ? h(
          'div',
          { class: 'rw-tabs', role: 'tablist', 'aria-label': 'Results by project' },
          results.map((result, position) => {
            const tab = h(
              'button',
              {
                type: 'button',
                role: 'tab',
                class: 'rw-tab',
                'aria-selected': 'false',
                onClick: () => {
                  show(position);
                },
              },
              h('span', { class: `rw-legend-dot rw-fill-${result.status}` }),
              result.projectName ?? `Result ${String(position + 1)}`,
              h('span', { class: 'rw-tab-meta' }, STATUS_LABEL[result.status]),
            );
            tabs.push(tab);
            return tab;
          }),
        )
      : null;

  const initialPosition = Math.max(
    0,
    results.findIndex((result) => result.id === requestedResultId),
  );
  if (results.length > 0) {
    show(initialPosition);
  }

  return h(
    'div',
    { class: 'rw-page' },
    h(
      'nav',
      { class: 'rw-breadcrumb', 'aria-label': 'Breadcrumb' },
      h('a', { class: 'rw-link', href: hrefFor(['tests']) }, 'Test Cases'),
      file !== undefined
        ? [h('span', { 'aria-hidden': 'true' }, '/'), h('span', { class: 'rw-mono' }, file)]
        : null,
    ),
    pageHeader(
      testCase.title,
      testCase.suiteHierarchy.length > 0 ? testCase.suiteHierarchy.join(' › ') : undefined,
    ),
    card(
      'Test information',
      h(
        'div',
        { class: 'rw-stack' },
        keyValues([
          ['Location', formatLocation(testCase.sourceLocation, file) ?? file],
          ['Full title', testCase.fullTitle],
          ['Framework', `${testCase.framework} · ${testCase.language}`],
          [
            'Tags',
            testCase.tags.length > 0
              ? h(
                  'div',
                  { class: 'rw-tags' },
                  testCase.tags.map((tag) => chip(tag, 'tag')),
                )
              : undefined,
          ],
          ['Discovery', discoveryLabel(discovery?.discoverySource, discoveryRan)],
          [
            'Declared with',
            modifiers.length > 0
              ? h(
                  'div',
                  { class: 'rw-tags' },
                  modifiers.map((modifier) => chip(modifier, 'muted')),
                )
              : undefined,
          ],
          [
            'Discovered',
            entry.discovered && discovery?.discoveredAt !== undefined
              ? formatDateTime(discovery.discoveredAt)
              : undefined,
          ],
          ['Test ID', h('code', null, testCase.id)],
          [
            'Framework test ID',
            testCase.discovery?.externalId !== undefined
              ? h('code', null, testCase.discovery.externalId)
              : undefined,
          ],
        ]),
      ),
    ),
    card(
      results.length > 1 ? `Results (${String(results.length)} projects)` : 'Result',
      results.length === 0
        ? emptyState(
            'Not executed',
            entry.discovered
              ? 'This test exists in the source code, but this report has no execution result for it. It may have been left out by test selection (for example a name, tag, or marker filter, an ignored path, or a project that was not selected), or the run stopped before reaching it. It is not counted as passed, failed, or skipped.'
              : 'This test case was part of the run but produced no result (for example, the run stopped before it started).',
          )
        : h('div', null, tabList, resultHost),
    ),
  );
}
