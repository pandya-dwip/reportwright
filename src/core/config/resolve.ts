import {
  DEFAULT_ATTACHMENT_CONFIG,
  DEFAULT_CONFIG,
  DEFAULT_DISCOVERY_CONFIG,
  DEFAULT_EXCLUDES,
  DEFAULT_REPORT_GENERATION_CONFIG,
} from './defaults.js';
import { ConfigValidationError, type ConfigValidationIssue } from './errors.js';
import type {
  AttachmentConfig,
  DiscoveryConfig,
  ReportGenerationConfig,
  ReportWrightConfig,
  ReportWrightUserConfig,
} from './types.js';

const VALID_THEMES = new Set<string>(['light', 'dark', 'system']);
const VALID_ATTACHMENT_MODES = new Set<string>(['copy', 'inline', 'link']);
const VALID_DISCOVERY_SCOPES = new Set<string>(['workspace', 'paths']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateNonEmptyString(
  value: unknown,
  field: string,
  issues: ConfigValidationIssue[],
): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    issues.push({ field, message: 'Expected a non-empty string.' });
  }
}

function validateBoolean(value: unknown, field: string, issues: ConfigValidationIssue[]): void {
  if (typeof value !== 'boolean') {
    issues.push({ field, message: 'Expected a boolean.' });
  }
}

function validateStringArray(
  value: unknown,
  field: string,
  issues: ConfigValidationIssue[],
  options?: { readonly allowEmpty?: boolean },
): void {
  if (!Array.isArray(value)) {
    issues.push({ field, message: 'Expected an array of non-empty strings.' });
    return;
  }

  if (options?.allowEmpty === false && value.length === 0) {
    issues.push({ field, message: 'Expected at least one non-empty string.' });
    return;
  }

  for (let index = 0; index < value.length; index += 1) {
    const item: unknown = value[index];
    if (typeof item !== 'string' || item.trim().length === 0) {
      issues.push({
        field: `${field}[${String(index)}]`,
        message: 'Expected a non-empty string.',
      });
    }
  }
}

function validateReportSection(raw: unknown, issues: ConfigValidationIssue[]): void {
  if (raw === undefined) {
    return;
  }

  if (!isPlainObject(raw)) {
    issues.push({ field: 'report', message: 'Expected a configuration object.' });
    return;
  }

  if (raw.enabled !== undefined) {
    validateBoolean(raw.enabled, 'report.enabled', issues);
  }
  if (raw.cleanOutputDir !== undefined) {
    validateBoolean(raw.cleanOutputDir, 'report.cleanOutputDir', issues);
  }
  if (raw.includePassedTests !== undefined) {
    validateBoolean(raw.includePassedTests, 'report.includePassedTests', issues);
  }
}

function validateAttachmentsSection(raw: unknown, issues: ConfigValidationIssue[]): void {
  if (raw === undefined) {
    return;
  }

  if (!isPlainObject(raw)) {
    issues.push({ field: 'attachments', message: 'Expected a configuration object.' });
    return;
  }

  if (raw.enabled !== undefined) {
    validateBoolean(raw.enabled, 'attachments.enabled', issues);
  }
  if (raw.mode !== undefined) {
    if (typeof raw.mode !== 'string' || !VALID_ATTACHMENT_MODES.has(raw.mode)) {
      issues.push({
        field: 'attachments.mode',
        message: 'Expected one of "copy", "inline", or "link".',
      });
    }
  }
  if (raw.outputDir !== undefined) {
    validateNonEmptyString(raw.outputDir, 'attachments.outputDir', issues);
  }
  if (raw.includeScreenshots !== undefined) {
    validateBoolean(raw.includeScreenshots, 'attachments.includeScreenshots', issues);
  }
  if (raw.includeVideos !== undefined) {
    validateBoolean(raw.includeVideos, 'attachments.includeVideos', issues);
  }
  if (raw.includeTraces !== undefined) {
    validateBoolean(raw.includeTraces, 'attachments.includeTraces', issues);
  }
  if (raw.maxFileSizeBytes !== undefined) {
    if (
      typeof raw.maxFileSizeBytes !== 'number' ||
      !Number.isFinite(raw.maxFileSizeBytes) ||
      raw.maxFileSizeBytes <= 0
    ) {
      issues.push({
        field: 'attachments.maxFileSizeBytes',
        message: 'Expected a finite positive number.',
      });
    }
  }
}

function validateDiscoverySection(raw: unknown, issues: ConfigValidationIssue[]): void {
  if (raw === undefined) {
    return;
  }

  if (!isPlainObject(raw)) {
    issues.push({ field: 'discovery', message: 'Expected a configuration object.' });
    return;
  }

  if (raw.enabled !== undefined) {
    validateBoolean(raw.enabled, 'discovery.enabled', issues);
  }
  if (raw.scope !== undefined) {
    if (typeof raw.scope !== 'string' || !VALID_DISCOVERY_SCOPES.has(raw.scope)) {
      issues.push({
        field: 'discovery.scope',
        message: 'Expected one of "workspace" or "paths".',
      });
    }
  }
  if (raw.testMatch !== undefined) {
    const discoveryEnabled = raw.enabled !== false;
    validateStringArray(raw.testMatch, 'discovery.testMatch', issues, {
      allowEmpty: !discoveryEnabled,
    });
  }
  if (raw.exclude !== undefined) {
    validateStringArray(raw.exclude, 'discovery.exclude', issues, { allowEmpty: true });
  }
  if (raw.rootDir !== undefined) {
    validateNonEmptyString(raw.rootDir, 'discovery.rootDir', issues);
  }
  if (raw.languages !== undefined) {
    validateStringArray(raw.languages, 'discovery.languages', issues, { allowEmpty: false });
  }
  if (raw.frameworks !== undefined) {
    validateStringArray(raw.frameworks, 'discovery.frameworks', issues, { allowEmpty: false });
  }
}

/**
 * Validates a user-supplied ReportWright configuration object without mutating it.
 * Throws `ConfigValidationError` identifying every invalid field if validation fails.
 */
export function validateConfig(userConfig: ReportWrightUserConfig): void {
  const raw: unknown = userConfig;
  if (!isPlainObject(raw)) {
    throw new ConfigValidationError([
      { field: '<root>', message: 'Configuration must be a plain object.' },
    ]);
  }

  const issues: ConfigValidationIssue[] = [];

  if (raw.title !== undefined) {
    validateNonEmptyString(raw.title, 'title', issues);
  }
  if (raw.projectName !== undefined) {
    validateNonEmptyString(raw.projectName, 'projectName', issues);
  }
  if (raw.outputDir !== undefined) {
    validateNonEmptyString(raw.outputDir, 'outputDir', issues);
  }
  if (raw.theme !== undefined) {
    if (typeof raw.theme !== 'string' || !VALID_THEMES.has(raw.theme)) {
      issues.push({
        field: 'theme',
        message: 'Expected one of "light", "dark", or "system".',
      });
    }
  }
  if (raw.adapter !== undefined) {
    validateNonEmptyString(raw.adapter, 'adapter', issues);
  }
  if (raw.adapters !== undefined) {
    validateStringArray(raw.adapters, 'adapters', issues, { allowEmpty: false });
  }
  if (raw.exclude !== undefined) {
    validateStringArray(raw.exclude, 'exclude', issues, { allowEmpty: true });
  }
  if (raw.adapterOptions !== undefined && !isPlainObject(raw.adapterOptions)) {
    issues.push({
      field: 'adapterOptions',
      message: 'Expected a plain object of adapter-specific options.',
    });
  }

  validateReportSection(raw.report, issues);
  validateAttachmentsSection(raw.attachments, issues);
  validateDiscoverySection(raw.discovery, issues);

  if (issues.length > 0) {
    throw new ConfigValidationError(issues);
  }
}

/**
 * Resolves and validates a user-supplied partial configuration against `DEFAULT_CONFIG`.
 *
 * Merge semantics:
 * - Nested objects (`report`, `attachments`, `discovery`) merge field-by-field with defaults.
 * - Arrays (`exclude`, `adapters`, `discovery.testMatch`, `discovery.exclude`, `discovery.languages`,
 *   `discovery.frameworks`) replace defaults when explicitly supplied rather than concatenating.
 * - Returns a frozen configuration without mutating caller inputs.
 */
export function resolveConfig(userConfig?: ReportWrightUserConfig): ReportWrightConfig {
  if (userConfig === undefined) {
    return DEFAULT_CONFIG;
  }

  validateConfig(userConfig);

  const report: ReportGenerationConfig = Object.freeze({
    enabled: userConfig.report?.enabled ?? DEFAULT_REPORT_GENERATION_CONFIG.enabled,
    cleanOutputDir:
      userConfig.report?.cleanOutputDir ?? DEFAULT_REPORT_GENERATION_CONFIG.cleanOutputDir,
    includePassedTests:
      userConfig.report?.includePassedTests ?? DEFAULT_REPORT_GENERATION_CONFIG.includePassedTests,
  });

  const attachments: AttachmentConfig = Object.freeze({
    enabled: userConfig.attachments?.enabled ?? DEFAULT_ATTACHMENT_CONFIG.enabled,
    mode: userConfig.attachments?.mode ?? DEFAULT_ATTACHMENT_CONFIG.mode,
    outputDir: (userConfig.attachments?.outputDir ?? DEFAULT_ATTACHMENT_CONFIG.outputDir).trim(),
    includeScreenshots:
      userConfig.attachments?.includeScreenshots ?? DEFAULT_ATTACHMENT_CONFIG.includeScreenshots,
    includeVideos: userConfig.attachments?.includeVideos ?? DEFAULT_ATTACHMENT_CONFIG.includeVideos,
    includeTraces: userConfig.attachments?.includeTraces ?? DEFAULT_ATTACHMENT_CONFIG.includeTraces,
    ...(userConfig.attachments?.maxFileSizeBytes !== undefined
      ? { maxFileSizeBytes: userConfig.attachments.maxFileSizeBytes }
      : {}),
  });

  const discovery: DiscoveryConfig = Object.freeze({
    enabled: userConfig.discovery?.enabled ?? DEFAULT_DISCOVERY_CONFIG.enabled,
    scope: userConfig.discovery?.scope ?? DEFAULT_DISCOVERY_CONFIG.scope,
    testMatch: Object.freeze([
      ...(userConfig.discovery?.testMatch ?? DEFAULT_DISCOVERY_CONFIG.testMatch),
    ]),
    exclude: Object.freeze([
      ...(userConfig.discovery?.exclude ?? DEFAULT_DISCOVERY_CONFIG.exclude),
    ]),
    ...(userConfig.discovery?.rootDir !== undefined
      ? { rootDir: userConfig.discovery.rootDir.trim() }
      : {}),
    ...(userConfig.discovery?.languages !== undefined
      ? { languages: Object.freeze([...userConfig.discovery.languages]) }
      : {}),
    ...(userConfig.discovery?.frameworks !== undefined
      ? { frameworks: Object.freeze([...userConfig.discovery.frameworks]) }
      : {}),
  });

  const exclude = Object.freeze([...(userConfig.exclude ?? DEFAULT_EXCLUDES)]);

  return Object.freeze({
    title: (userConfig.title ?? DEFAULT_CONFIG.title).trim(),
    projectName: (userConfig.projectName ?? DEFAULT_CONFIG.projectName).trim(),
    outputDir: (userConfig.outputDir ?? DEFAULT_CONFIG.outputDir).trim(),
    theme: userConfig.theme ?? DEFAULT_CONFIG.theme,
    adapter: (userConfig.adapter ?? DEFAULT_CONFIG.adapter).trim(),
    ...(userConfig.adapters !== undefined
      ? { adapters: Object.freeze(userConfig.adapters.map((item) => item.trim())) }
      : {}),
    report,
    attachments,
    discovery,
    exclude,
    ...(userConfig.adapterOptions !== undefined
      ? { adapterOptions: Object.freeze({ ...userConfig.adapterOptions }) }
      : {}),
  });
}
