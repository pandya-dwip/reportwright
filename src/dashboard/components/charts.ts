import type { TestStatus } from '../../core/models/common.js';
import type { StatusCounts } from '../../generator/types.js';
import { h, setStyle, svg } from '../scripts/dom.js';
import { STATUS_LABEL } from '../scripts/format.js';

const CHART_STATUSES: readonly TestStatus[] = [
  'passed',
  'failed',
  'timedOut',
  'interrupted',
  'expectedFailure',
  'skipped',
  'unknown',
];

/** Donut of result statuses with an accessible legend; zero-count statuses are left out. */
export function statusDonut(counts: StatusCounts, total: number): HTMLElement {
  const size = 148;
  const stroke = 18;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const segments = CHART_STATUSES.filter((status) => counts[status] > 0);

  const chart = svg('svg', {
    width: size,
    height: size,
    viewBox: `0 0 ${String(size)} ${String(size)}`,
    class: 'rw-donut',
    role: 'img',
    'aria-label': segments
      .map((status) => `${STATUS_LABEL[status]}: ${String(counts[status])}`)
      .join(', '),
  });
  chart.appendChild(
    svg('circle', {
      cx: size / 2,
      cy: size / 2,
      r: radius,
      fill: 'none',
      'stroke-width': stroke,
      class: 'rw-donut-track',
    }),
  );
  let offset = 0;
  for (const status of segments) {
    const length = (counts[status] / total) * circumference;
    chart.appendChild(
      svg('circle', {
        cx: size / 2,
        cy: size / 2,
        r: radius,
        fill: 'none',
        'stroke-width': stroke,
        'stroke-dasharray': `${String(length)} ${String(circumference - length)}`,
        'stroke-dashoffset': String(-offset),
        transform: `rotate(-90 ${String(size / 2)} ${String(size / 2)})`,
        class: `rw-stroke-${status}`,
      }),
    );
    offset += length;
  }

  return h(
    'div',
    { class: 'rw-donut-wrap' },
    h(
      'div',
      { class: 'rw-donut-figure' },
      chart,
      h(
        'div',
        { class: 'rw-donut-center' },
        h('strong', null, total.toLocaleString()),
        h('span', null, total === 1 ? 'result' : 'results'),
      ),
    ),
    h(
      'ul',
      { class: 'rw-legend' },
      segments.map((status) =>
        h(
          'li',
          null,
          h('span', { class: `rw-legend-dot rw-fill-${status}` }),
          h('span', { class: 'rw-legend-label' }, STATUS_LABEL[status]),
          h('span', { class: 'rw-legend-value' }, counts[status].toLocaleString()),
          h(
            'span',
            { class: 'rw-legend-pct' },
            `${((counts[status] / total) * 100).toFixed(total > 0 ? 1 : 0)}%`,
          ),
        ),
      ),
    ),
  );
}

/** Horizontal stacked bar of status counts. */
export function statusBar(counts: StatusCounts, total: number): HTMLElement {
  const bar = h('div', {
    class: 'rw-bar',
    role: 'img',
    'aria-label': CHART_STATUSES.filter((s) => counts[s] > 0)
      .map((s) => `${STATUS_LABEL[s]} ${String(counts[s])}`)
      .join(', '),
  });
  for (const status of CHART_STATUSES) {
    if (counts[status] === 0 || total === 0) {
      continue;
    }
    const segment = h('span', {
      class: `rw-fill-${status}`,
      title: `${STATUS_LABEL[status]}: ${String(counts[status])}`,
    });
    setStyle(segment, 'width', `${String((counts[status] / total) * 100)}%`);
    bar.appendChild(segment);
  }
  return bar;
}
