import type { ReportTheme } from '../../core/config/types.js';
import { card, chip, keyValues, lazyDetails, pageHeader } from '../components/ui.js';
import type { ReportIndex } from '../scripts/data.js';
import { h } from '../scripts/dom.js';
import { formatDateTime, formatDuration, formatPercent } from '../scripts/format.js';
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

/** Static discovery settings, scan counts, and diagnostics. */
function discoverySection(index: ReportIndex): HTMLElement {
  const run = index.doc.dataset.discovery;
  const coverage = index.doc.summary.discovery;
  if (run === undefined || coverage === null) {
    return card(
      'Test discovery',
      h(
        'p',
        { class: 'rw-muted' },
        'Static test discovery did not run for this report, so tests that were not executed are not listed.',
      ),
    );
  }
  const counts = run.summary;
  return card(
    'Test discovery',
    h(
      'div',
      { class: 'rw-stack' },
      h(
        'div',
        { class: 'rw-grid-2' },
        keyValues([
          ['Status', 'Enabled'],
          ['Root directory', h('code', null, run.rootDir)],
          ['Scope', run.scope],
          [
            'Discovery adapters',
            run.adapters.length > 0
              ? run.adapters.map((adapter) => adapter.name).join(', ')
              : 'None matched the configured frameworks and languages',
          ],
          ['Discovered', formatDateTime(run.startedAt)],
          ['Scan duration', formatDuration(run.durationMs)],
          [
            'Coverage',
            `${formatPercent(coverage.coverage)} (${String(coverage.executed)} of ${String(coverage.discovered)} discovered tests executed)`,
          ],
        ]),
        keyValues([
          ['Tests discovered', String(counts.testsDiscovered)],
          ['Files scanned', String(counts.filesScanned)],
          ['Files inspected', String(counts.filesInspected)],
          ['Files parsed', String(counts.filesParsed)],
          ['Files with tests', String(counts.filesWithTests)],
          ['Files with parse errors', String(counts.filesWithParseErrors)],
          ['Unsupported files', String(counts.filesUnsupported)],
          ['Out of scope', String(counts.filesOutOfScope)],
          ['Skipped files', String(counts.filesSkipped)],
          [
            'Excluded',
            `${String(counts.filesExcluded)} files, ${String(counts.directoriesExcluded)} directories`,
          ],
        ]),
      ),
      run.diagnostics.length > 0
        ? lazyDetails(
            `Discovery diagnostics (${String(run.diagnostics.length + run.omittedDiagnostics)})`,
            () =>
              h(
                'div',
                null,
                h(
                  'ul',
                  { class: 'rw-diagnostics' },
                  run.diagnostics.map((item) =>
                    h(
                      'li',
                      null,
                      chip(item.severity, 'muted'),
                      ' ',
                      h('code', null, item.code),
                      ' ',
                      item.message,
                      item.relativeFilePath !== undefined
                        ? h(
                            'span',
                            { class: 'rw-muted rw-small rw-mono' },
                            ` ${item.relativeFilePath}${item.location !== undefined ? `:${String(item.location.line)}` : ''}`,
                          )
                        : null,
                    ),
                  ),
                ),
                run.omittedDiagnostics > 0
                  ? h(
                      'p',
                      { class: 'rw-muted rw-small' },
                      `${String(run.omittedDiagnostics)} more repeated diagnostics were not stored.`,
                    )
                  : null,
              ),
          )
        : h('p', { class: 'rw-muted rw-small' }, 'No discovery problems were recorded.'),
    ),
  );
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
    discoverySection(index),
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
