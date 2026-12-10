import type { ReportTheme } from '../../core/config/types.js';
import { card, keyValues, lazyDetails, pageHeader } from '../components/ui.js';
import type { ReportIndex } from '../scripts/data.js';
import { h } from '../scripts/dom.js';
import { formatDateTime } from '../scripts/format.js';
import { currentThemePreference, saveThemePreference } from '../scripts/theme.js';

function themeControl(): HTMLElement {
  const options: readonly (readonly [ReportTheme, string])[] = [
    ['light', 'Light'],
    ['dark', 'Dark'],
    ['system', 'System'],
  ];
  const buttons: HTMLButtonElement[] = [];
  const refresh = (): void => {
    const current = currentThemePreference();
    buttons.forEach((button) => {
      button.setAttribute('aria-pressed', String(button.value === current));
    });
  };
  const group = h(
    'div',
    { class: 'rw-segmented', role: 'group', 'aria-label': 'Theme' },
    options.map(([value, label]) => {
      const button = h(
        'button',
        {
          type: 'button',
          class: 'rw-segment',
          value,
          onClick: () => {
            saveThemePreference(value);
            refresh();
          },
        },
        label,
      );
      buttons.push(button);
      return button;
    }),
  );
  refresh();
  return group;
}

/** Report metadata and environment. Only known, non-secret fields are shown (no raw environment variables). */
export function renderSettings(index: ReportIndex): HTMLElement {
  const { doc } = index;
  const { metadata } = doc.dataset;
  const execution = doc.dataset.executions[0];
  const diagnostics = doc.dataset.diagnostics ?? [];
  const browsers =
    execution?.browsers ?? (execution?.browser !== undefined ? [execution.browser] : []);

  return h(
    'div',
    { class: 'rw-page' },
    pageHeader('Report Settings', 'Report metadata, environment, and diagnostics.'),
    card(
      'Appearance',
      h('div', { class: 'rw-inline' }, h('span', { class: 'rw-muted' }, 'Theme'), themeControl()),
    ),
    h(
      'div',
      { class: 'rw-grid-2' },
      card(
        'Report',
        keyValues([
          ['Title', doc.settings.title],
          ['Project', metadata.projectName],
          ['Report ID', h('code', null, metadata.reportId)],
          ['ReportWright version', doc.generator.version],
          ['Schema version', doc.schemaVersion],
          ['Data collected', formatDateTime(metadata.generatedAt)],
          ['Report generated', formatDateTime(doc.generator.generatedAt)],
        ]),
      ),
      execution !== undefined
        ? card(
            'Environment',
            keyValues([
              [
                'Framework',
                `${execution.framework.name}${execution.framework.version !== undefined ? ` ${execution.framework.version}` : ''}`,
              ],
              [
                'Runtime',
                `${execution.runtime.name}${execution.runtime.version !== undefined ? ` ${execution.runtime.version}` : ''}`,
              ],
              [
                'Operating system',
                [
                  execution.operatingSystem.name ?? execution.operatingSystem.platform,
                  execution.operatingSystem.release,
                  execution.operatingSystem.arch,
                ]
                  .filter((part) => part !== undefined)
                  .join(' · '),
              ],
              [
                'Browsers',
                browsers.length > 0
                  ? browsers.map((browser) => browser.name).join(', ')
                  : undefined,
              ],
              ['Projects', execution.projects?.join(', ')],
              ['Execution started', formatDateTime(execution.startedAt)],
              [
                'Execution finished',
                execution.finishedAt !== undefined
                  ? formatDateTime(execution.finishedAt)
                  : undefined,
              ],
              ['CI provider', execution.environment?.ciProvider],
              ['Branch', execution.environment?.branch],
            ]),
          )
        : card(
            'Environment',
            h('p', { class: 'rw-muted' }, 'No execution information was recorded.'),
          ),
    ),
    card(
      `Diagnostics (${String(doc.warnings.length + diagnostics.length)})`,
      doc.warnings.length + diagnostics.length === 0
        ? h(
            'p',
            { class: 'rw-muted' },
            'No problems were recorded while collecting data or generating this report.',
          )
        : h(
            'div',
            { class: 'rw-stack' },
            h(
              'p',
              { class: 'rw-muted rw-small' },
              'Non-fatal problems recorded while collecting test data and generating this report.',
            ),
            doc.warnings.length > 0
              ? lazyDetails(`Report generation warnings (${String(doc.warnings.length)})`, () =>
                  h(
                    'ul',
                    { class: 'rw-diagnostics' },
                    doc.warnings.map((issue) =>
                      h(
                        'li',
                        null,
                        h('code', null, issue.code),
                        ' ',
                        issue.message,
                        issue.path !== undefined
                          ? h('span', { class: 'rw-muted rw-small' }, ` (${issue.path})`)
                          : null,
                      ),
                    ),
                  ),
                )
              : null,
            diagnostics.length > 0
              ? lazyDetails(`Collection diagnostics (${String(diagnostics.length)})`, () =>
                  h(
                    'ul',
                    { class: 'rw-diagnostics' },
                    diagnostics.map((item) =>
                      h('li', null, h('code', null, item.code), ' ', item.message),
                    ),
                  ),
                )
              : null,
          ),
    ),
  );
}
