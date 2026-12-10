import './styles/report.css';

import { icon, type IconName } from './components/icons.js';
import { renderAttachments } from './pages/attachments.js';
import { renderExecutions } from './pages/executions.js';
import { renderFailures } from './pages/failures.js';
import { renderOverview } from './pages/overview.js';
import { renderTestDetail } from './pages/test-detail.js';
import { renderTests } from './pages/tests.js';
import { renderSettings } from './pages/settings.js';
import { buildIndex, loadDocument, type ReportIndex } from './scripts/data.js';
import { h } from './scripts/dom.js';
import { formatDateTime } from './scripts/format.js';
import { currentRoute, hrefFor, type Route } from './scripts/router.js';
import {
  applyTheme,
  currentThemePreference,
  loadThemePreference,
  saveThemePreference,
  watchSystemTheme,
} from './scripts/theme.js';

interface NavItem {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly render: (index: ReportIndex, route: Route) => HTMLElement;
  readonly count?: (index: ReportIndex) => number;
}

const NAV: readonly NavItem[] = [
  { id: 'overview', label: 'Overview', icon: 'overview', render: renderOverview },
  {
    id: 'tests',
    label: 'Test Cases',
    icon: 'tests',
    render: renderTests,
    count: (index) => index.testCases.length,
  },
  { id: 'executions', label: 'Test Executions', icon: 'executions', render: renderExecutions },
  {
    id: 'failures',
    label: 'Failures & Analysis',
    icon: 'failures',
    render: renderFailures,
    count: (index) => {
      const counts = index.doc.summary.results.counts;
      return counts.failed + counts.timedOut + counts.interrupted;
    },
  },
  {
    id: 'attachments',
    label: 'Attachments',
    icon: 'attachments',
    render: renderAttachments,
    count: (index) => index.attachments.length,
  },
  { id: 'settings', label: 'Report Settings', icon: 'settings', render: renderSettings },
];

const OVERALL_LABEL = {
  passed: 'Passed',
  failed: 'Failed',
  interrupted: 'Interrupted',
  empty: 'No results',
} as const;
const narrowScreen = (): boolean => window.matchMedia('(max-width: 900px)').matches;

function mount(index: ReportIndex): void {
  const { doc } = index;
  const execution = doc.dataset.executions[0];
  const main = h('main', { class: 'rw-main', id: 'rw-main', tabindex: '-1' });
  const navLinks = new Map<string, HTMLAnchorElement>();

  const toggleSidebar = (): void => {
    const { classList } = document.body;
    const expanded = narrowScreen()
      ? classList.toggle('rw-sidebar-open')
      : !classList.toggle('rw-sidebar-collapsed');
    menuButton.setAttribute('aria-expanded', String(expanded));
  };

  const menuButton = h(
    'button',
    {
      type: 'button',
      class: 'rw-icon-btn',
      'aria-label': 'Toggle navigation',
      'aria-controls': 'rw-sidebar',
      'aria-expanded': String(!narrowScreen()),
      onClick: toggleSidebar,
    },
    icon('menu'),
  );

  const themeButton = h('button', {
    type: 'button',
    class: 'rw-icon-btn',
    'aria-label': 'Toggle dark theme',
    title: 'Toggle light/dark theme',
    onClick: () => {
      saveThemePreference(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
      themeButton.replaceChildren(
        icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon'),
      );
    },
  });

  const header = h(
    'header',
    { class: 'rw-header' },
    menuButton,
    h(
      'a',
      { class: 'rw-brand', href: hrefFor(['overview']), 'aria-label': 'ReportWright overview' },
      h('span', { class: 'rw-brand-mark' }, icon('check', 16)),
      h('span', { class: 'rw-brand-name' }, 'ReportWright'),
    ),
    h('span', { class: 'rw-header-divider', 'aria-hidden': 'true' }),
    h(
      'div',
      { class: 'rw-header-title' },
      h('span', { class: 'rw-header-report' }, doc.settings.title),
      h(
        'span',
        { class: 'rw-header-meta' },
        [
          doc.dataset.metadata.projectName,
          execution !== undefined ? formatDateTime(execution.startedAt) : undefined,
        ]
          .filter((part) => part !== undefined)
          .join(' · '),
      ),
    ),
    h('span', { class: 'rw-header-spacer' }),
    h(
      'span',
      { class: `rw-run-status rw-run-${doc.summary.overallStatus}`, title: 'Overall run status' },
      h('span', { class: 'rw-run-dot' }),
      OVERALL_LABEL[doc.summary.overallStatus],
    ),
    themeButton,
  );

  const sidebar = h(
    'nav',
    { class: 'rw-sidebar', id: 'rw-sidebar', 'aria-label': 'Report sections' },
    h(
      'ul',
      { class: 'rw-nav' },
      NAV.map((item) => {
        const count = item.count?.(index);
        const link = h(
          'a',
          {
            class: 'rw-nav-item',
            href: hrefFor([item.id]),
            title: item.label,
            onClick: () => {
              document.body.classList.remove('rw-sidebar-open');
            },
          },
          icon(item.icon),
          h('span', { class: 'rw-nav-label' }, item.label),
          count !== undefined && count > 0
            ? h(
                'span',
                { class: `rw-nav-count${item.id === 'failures' ? ' rw-nav-count-danger' : ''}` },
                count.toLocaleString(),
              )
            : null,
        );
        navLinks.set(item.id, link);
        return h('li', null, link);
      }),
    ),
    h('p', { class: 'rw-sidebar-footer' }, `ReportWright ${doc.generator.version}`),
  );

  const backdrop = h('div', {
    class: 'rw-backdrop',
    onClick: () => {
      document.body.classList.remove('rw-sidebar-open');
    },
  });

  const render = (): void => {
    const route = currentRoute();
    const section = route.path[0] === 'test' ? 'tests' : (route.path[0] ?? 'overview');
    const item =
      route.path[0] === 'test' ? undefined : NAV.find((candidate) => candidate.id === section);
    for (const [id, link] of navLinks) {
      if (id === section) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    }
    let page: HTMLElement;
    try {
      page =
        route.path[0] === 'test'
          ? renderTestDetail(index, route)
          : ((item ?? NAV[0])?.render(index, route) ?? h('div'));
    } catch (error) {
      page = h(
        'div',
        { class: 'rw-page' },
        h(
          'p',
          { class: 'rw-error-banner' },
          `This view could not be displayed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
    main.replaceChildren(h('div', { class: 'rw-main-inner' }, page));
    window.scrollTo(0, 0);
  };

  themeButton.appendChild(icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon'));
  const app = h('div', { class: 'rw-app' }, header, sidebar, backdrop, main);
  document.getElementById('app')?.replaceChildren(app);
  window.addEventListener('hashchange', render);
  render();
}

function boot(): void {
  try {
    const doc = loadDocument();
    applyTheme(loadThemePreference(doc.settings.theme));
    watchSystemTheme();
    if (currentThemePreference() === 'system') {
      applyTheme('system');
    }
    mount(buildIndex(doc));
  } catch (error) {
    document
      .getElementById('app')
      ?.replaceChildren(
        h(
          'p',
          { class: 'rw-error-banner' },
          `The report data could not be loaded: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
  }
}

boot();
