import type { ReportTheme } from '../core/config/types.js';

/**
 * Restrictive policy for the generated page: only the report's own stylesheet and script may load,
 * images and media only from the report folder, and no network connections of any kind.
 */
export const REPORT_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "media-src 'self'",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** Escapes text for HTML element content and double-quoted attribute values. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface IndexHtmlInput {
  readonly title: string;
  readonly theme: ReportTheme;
  readonly generatorVersion: string;
  /** Report JSON already escaped with `escapeJsonForHtml()`. */
  readonly escapedDataJson: string;
}

/** Renders the static HTML shell; the dashboard script builds the UI from the embedded data. */
export function renderIndexHtml(input: IndexHtmlInput): string {
  const initialTheme = input.theme === 'dark' ? 'dark' : 'light';
  return `<!doctype html>
<html lang="en" data-theme="${initialTheme}" data-theme-preference="${input.theme}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta http-equiv="Content-Security-Policy" content="${REPORT_CONTENT_SECURITY_POLICY}" />
    <meta name="referrer" content="no-referrer" />
    <meta name="generator" content="ReportWright ${escapeHtml(input.generatorVersion)}" />
    <title>${escapeHtml(input.title)}</title>
    <link rel="stylesheet" href="assets/css/report.css" />
  </head>
  <body>
    <noscript><p class="rw-noscript">This report needs JavaScript enabled to display.</p></noscript>
    <div id="app"></div>
    <script id="reportwright-data" type="application/json">${input.escapedDataJson}</script>
    <script src="assets/js/report.js"></script>
  </body>
</html>
`;
}

export const REPORT_README = `ReportWright test report
========================

Open index.html in a web browser. No server or internet connection is needed:
all data, styles, scripts, and copied attachments are inside this folder.

To share the report, zip this whole folder. Keep the folder structure intact.

  index.html          The report (report data is embedded in this file)
  data/report.json    Machine-readable copy of the report data
  assets/             Report styles and script
  attachments/        Screenshots, videos, traces, and other test attachments
`;
