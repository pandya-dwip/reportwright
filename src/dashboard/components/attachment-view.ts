import type { Attachment } from '../../core/models/attachment.js';
import type { AttachmentAssetStatus, ReportAssetInfo } from '../../generator/types.js';
import { h, type Child } from '../scripts/dom.js';
import { formatBytes } from '../scripts/format.js';
import { icon } from './icons.js';
import { chip } from './ui.js';

const ASSET_LABEL: Readonly<Record<AttachmentAssetStatus, string>> = {
  available: 'Available',
  linked: 'Linked',
  'metadata-only': 'Metadata only',
  missing: 'Missing',
  'too-large': 'Too large',
  failed: 'Failed',
};

export function assetBadge(status: AttachmentAssetStatus): HTMLElement {
  return h('span', { class: `rw-badge rw-asset-${status}` }, ASSET_LABEL[status]);
}

export function assetStatusLabel(status: AttachmentAssetStatus): string {
  return ASSET_LABEL[status];
}

function openLink(href: string, label: string): HTMLElement {
  return h(
    'a',
    { class: 'rw-btn rw-btn-small', href, target: '_blank', rel: 'noopener noreferrer' },
    icon('external', 14),
    label,
  );
}

/** Preview body for an attachment, driven entirely by its recorded availability. */
export function attachmentPreview(attachment: Attachment, asset: ReportAssetInfo): HTMLElement {
  const href = asset.href;
  const available =
    (asset.status === 'available' || asset.status === 'linked') && href !== undefined;
  const contentType = attachment.contentType.toLowerCase();
  const parts: Child[] = [];

  if (!available) {
    parts.push(
      h(
        'p',
        { class: 'rw-attachment-note' },
        asset.message ?? 'The attachment content is not available in this report.',
      ),
    );
    if (attachment.filePath !== undefined) {
      parts.push(
        h(
          'p',
          { class: 'rw-muted rw-small' },
          'Original path: ',
          h('code', null, attachment.filePath),
        ),
      );
    }
    return h('div', { class: 'rw-attachment-preview' }, parts);
  }

  const isActiveText = asset.message !== undefined;
  if (!isActiveText && contentType.startsWith('image/') && !contentType.includes('svg')) {
    parts.push(
      h(
        'a',
        { href, target: '_blank', rel: 'noopener noreferrer', class: 'rw-image-link' },
        h('img', { src: href, alt: attachment.name, loading: 'lazy', class: 'rw-image' }),
      ),
    );
  } else if (!isActiveText && contentType.startsWith('video/')) {
    parts.push(h('video', { src: href, controls: true, preload: 'metadata', class: 'rw-video' }));
  } else if (asset.previewText !== undefined) {
    parts.push(
      h('pre', { class: 'rw-code rw-attachment-text' }, asset.previewText),
      asset.previewTruncated === true
        ? h(
            'p',
            { class: 'rw-muted rw-small' },
            'Preview truncated. Open the file to see the full content.',
          )
        : null,
    );
  } else if (attachment.type === 'trace') {
    parts.push(
      h(
        'p',
        { class: 'rw-attachment-note' },
        'Playwright traces open in the Trace Viewer: download the file and run ',
        h('code', null, 'npx playwright show-trace <file>'),
        '.',
      ),
    );
  } else {
    parts.push(h('p', { class: 'rw-attachment-note' }, 'No inline preview for this file type.'));
  }
  if (asset.message !== undefined) {
    parts.push(h('p', { class: 'rw-muted rw-small' }, asset.message));
  }
  parts.push(
    h(
      'div',
      { class: 'rw-attachment-actions' },
      openLink(href, attachment.type === 'trace' ? 'Download trace' : 'Open file'),
    ),
  );
  return h('div', { class: 'rw-attachment-preview' }, parts);
}

/** Card with name, category, content type, size, availability, and preview. */
export function attachmentCard(attachment: Attachment, asset: ReportAssetInfo): HTMLElement {
  return h(
    'article',
    { class: 'rw-attachment' },
    h(
      'header',
      { class: 'rw-attachment-header' },
      h('span', { class: 'rw-attachment-icon' }, icon('file', 16)),
      h('span', { class: 'rw-attachment-name' }, attachment.name),
      assetBadge(asset.status),
    ),
    h(
      'div',
      { class: 'rw-attachment-meta' },
      chip(attachment.type, 'muted'),
      h('span', null, attachment.contentType),
      h('span', null, formatBytes(attachment.sizeBytes)),
    ),
    attachmentPreview(attachment, asset),
  );
}
