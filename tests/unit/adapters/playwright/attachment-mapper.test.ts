import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { mapPlaywrightAttachments } from '../../../../src/adapters/playwright/mapper/attachment-mapper.js';
import { resolveConfig } from '../../../../src/index.js';

describe('Playwright attachment mapping', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('maps file-backed, body-backed, and custom attachments without embedding binary buffers', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-att-'));
    tempDirs.push(tmpRoot);

    const screenshotPath = path.join(tmpRoot, 'test-results', 'shot.png');
    fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
    fs.writeFileSync(screenshotPath, Buffer.from([137, 80, 78, 71]));

    const config = resolveConfig();
    const mapped = mapPlaywrightAttachments(
      [
        { name: 'screenshot', contentType: 'image/png', path: screenshotPath },
        { name: 'video', contentType: 'video/webm', path: path.join(tmpRoot, 'missing.webm') },
        { name: 'api-payload', contentType: 'application/json', body: Buffer.from('{"ok":true}') },
        { name: 'stdout-log', contentType: 'text/plain', body: Buffer.from('hello') },
      ],
      'res-1-attempt-1',
      config.attachments,
      tmpRoot,
    );

    expect(mapped.attachments).toHaveLength(4);

    const shot = mapped.attachments?.[0];
    expect(shot?.type).toBe('screenshot');
    expect(shot?.filePath).toBe(screenshotPath);
    expect(shot?.relativePath).toBe('test-results/shot.png');
    expect(shot?.sizeBytes).toBe(4);
    expect(shot?.metadata).toEqual({ source: 'file' });

    const missingVideo = mapped.attachments?.[1];
    expect(missingVideo?.type).toBe('video');
    expect(missingVideo?.metadata).toEqual({ source: 'file', missingFile: true });
    expect(mapped.diagnostics.some((d) => d.code === 'ATTACHMENT_FILE_MISSING')).toBe(true);

    const jsonBody = mapped.attachments?.[2];
    expect(jsonBody?.type).toBe('json');
    expect(jsonBody?.sizeBytes).toBe(11);
    expect(jsonBody?.metadata).toEqual({ source: 'buffer', materialized: false });
    expect('body' in (jsonBody ?? {})).toBe(false);

    const logBody = mapped.attachments?.[3];
    expect(logBody?.type).toBe('log');
    expect(logBody?.sizeBytes).toBe(5);
  });

  it('respects disabled attachments and per-type filters', () => {
    const disabledConfig = resolveConfig({ attachments: { enabled: false } });
    const disabledResult = mapPlaywrightAttachments(
      [{ name: 'screenshot', contentType: 'image/png', path: 'shot.png' }],
      'res-1-attempt-1',
      disabledConfig.attachments,
    );
    expect(disabledResult.attachments).toBeUndefined();
    expect(disabledResult.diagnostics).toEqual([]);

    const filteredConfig = resolveConfig({
      attachments: {
        includeScreenshots: false,
        includeVideos: true,
        includeTraces: false,
      },
    });
    const filteredResult = mapPlaywrightAttachments(
      [
        { name: 'screenshot', contentType: 'image/png', body: Buffer.from('img') },
        { name: 'trace', contentType: 'application/zip', body: Buffer.from('zip') },
        { name: 'video', contentType: 'video/webm', body: Buffer.from('vid') },
      ],
      'res-2-attempt-1',
      filteredConfig.attachments,
    );
    expect(filteredResult.attachments).toHaveLength(1);
    expect(filteredResult.attachments?.[0]?.type).toBe('video');
  });

  it('handles invalid attachment metadata safely with diagnostics', () => {
    const config = resolveConfig();
    const result = mapPlaywrightAttachments(
      [{ name: '', contentType: '' }],
      'res-3-attempt-1',
      config.attachments,
    );

    expect(result.attachments).toHaveLength(1);
    expect(result.attachments?.[0]?.name).toBe('attachment-1');
    expect(result.attachments?.[0]?.contentType).toBe('application/octet-stream');
    expect(result.attachments?.[0]?.type).toBe('custom');
    expect(result.diagnostics.some((d) => d.code === 'ATTACHMENT_INVALID_METADATA')).toBe(true);
  });
});
