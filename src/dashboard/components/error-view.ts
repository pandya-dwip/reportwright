import type { ErrorInfo } from '../../core/models/common.js';
import { h } from '../scripts/dom.js';
import { formatLocation } from '../scripts/format.js';
import { lazyDetails } from './ui.js';

const MAX_MESSAGE_CHARS = 20_000;

function clip(text: string): string {
  return text.length > MAX_MESSAGE_CHARS
    ? `${text.slice(0, MAX_MESSAGE_CHARS)}\n… (${(text.length - MAX_MESSAGE_CHARS).toLocaleString()} more characters)`
    : text;
}

/** Renders an error as plain text: message, expected/actual, location, snippet, stack, cause. */
export function errorView(error: ErrorInfo, depth = 0): HTMLElement {
  const location = formatLocation(error.location);
  return h(
    'div',
    { class: 'rw-error' },
    error.name !== undefined && !error.message.startsWith(error.name)
      ? h('p', { class: 'rw-error-name' }, error.name)
      : null,
    h('pre', { class: 'rw-code rw-code-wrap rw-error-message' }, clip(error.message)),
    error.expected !== undefined || error.actual !== undefined
      ? h(
          'div',
          { class: 'rw-expect' },
          error.expected !== undefined
            ? h(
                'div',
                { class: 'rw-expect-col rw-expect-expected' },
                h('span', { class: 'rw-expect-label' }, 'Expected'),
                h('pre', { class: 'rw-code rw-code-wrap' }, error.expected),
              )
            : null,
          error.actual !== undefined
            ? h(
                'div',
                { class: 'rw-expect-col rw-expect-actual' },
                h('span', { class: 'rw-expect-label' }, 'Received'),
                h('pre', { class: 'rw-code rw-code-wrap' }, error.actual),
              )
            : null,
        )
      : null,
    location !== undefined
      ? h(
          'p',
          { class: 'rw-error-location' },
          h('span', { class: 'rw-muted' }, 'at '),
          h('code', null, location),
        )
      : null,
    error.snippet !== undefined
      ? h('pre', { class: 'rw-code rw-snippet' }, clip(error.snippet))
      : null,
    error.stack !== undefined
      ? lazyDetails('Stack trace', () => h('pre', { class: 'rw-code' }, clip(error.stack ?? '')))
      : null,
    error.cause !== undefined && depth < 5
      ? h(
          'div',
          { class: 'rw-error-cause' },
          h('p', { class: 'rw-muted' }, 'Caused by'),
          errorView(error.cause, depth + 1),
        )
      : null,
  );
}
