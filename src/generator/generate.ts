import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { REPORTWRIGHT_VERSION } from '../core/version.js';
import { resolveConfig } from '../core/config/resolve.js';
import type { ReportDataset } from '../core/models/report-dataset.js';
import { processAttachments } from './assets.js';
import { escapeJsonForHtml, serializeReportDocument, toJsonCompatible } from './serialize.js';
import { computeFailureGroups, computeReportSummary } from './summary.js';
import { REPORT_README, renderIndexHtml } from './template.js';
import {
  REPORT_DOCUMENT_FORMAT,
  ReportGenerationError,
  ReportValidationError,
  type GenerateReportOptions,
  type GenerateReportResult,
  type ReportDocument,
} from './types.js';
import { validateReportDataset } from './validate.js';

/** Marker file identifying a directory created by ReportWright (safe to clean). */
const OUTPUT_MARKER = '.reportwright';

/**
 * Finds the built dashboard bundle: `dist/dashboard` next to the published bundle, or the
 * repository's `dist/dashboard` when running from source (tests).
 */
async function loadDashboardAssets(): Promise<{ script: string; styles: string }> {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  // ponytail: two fixed locations (published bundle, source checkout); add a lookup option if layouts multiply.
  const candidates = [
    path.join(moduleDir, 'dashboard'),
    path.resolve(moduleDir, '..', '..', 'dist', 'dashboard'),
  ];
  for (const dir of candidates) {
    try {
      const [script, styles] = await Promise.all([
        fs.readFile(path.join(dir, 'report.js'), 'utf8'),
        fs.readFile(path.join(dir, 'report.css'), 'utf8'),
      ]);
      return { script, styles };
    } catch {
      // try the next location
    }
  }
  throw new ReportGenerationError(
    'ReportWright dashboard assets were not found. If running from source, run "npm run build" first.',
  );
}

function isSameOrAncestor(candidate: string, dir: string): boolean {
  const relative = path.relative(candidate, dir);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Refuses to write into the filesystem root, the working/base/home directory, or any of their
 * ancestors, and only cleans directories that ReportWright created before.
 */
async function prepareOutputDir(outputDir: string, clean: boolean, baseDir: string): Promise<void> {
  const real = (dir: string): Promise<string> => fs.realpath(dir).catch(() => path.resolve(dir));
  // Compare real paths too, so a symlinked outputDir cannot point at a protected directory.
  const candidates = [outputDir, await real(outputDir)];
  const protectedDirs = [path.parse(outputDir).root, process.cwd(), baseDir, os.homedir()];
  const protectedReal = [...protectedDirs.map((dir) => path.resolve(dir))];
  for (const dir of protectedDirs) {
    protectedReal.push(await real(dir));
  }
  if (candidates.some((c) => protectedReal.some((dir) => isSameOrAncestor(c, dir)))) {
    throw new ReportGenerationError(
      `Refusing to use "${outputDir}" as the report directory: it contains the project, working, or home directory.`,
    );
  }
  if (clean) {
    let entries: string[] = [];
    try {
      entries = await fs.readdir(outputDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
    if (entries.length > 0 && !entries.includes(OUTPUT_MARKER)) {
      throw new ReportGenerationError(
        `Refusing to clean "${outputDir}": it was not created by ReportWright. Remove it or choose another outputDir.`,
      );
    }
    await fs.rm(outputDir, { recursive: true, force: true });
  }
  await fs.mkdir(outputDir, { recursive: true });
}

/** Removes duplicate references so the report renders each relationship once. */
function prepareDataset(dataset: ReportDataset): ReportDataset {
  const unique = <T>(items: readonly T[]): T[] => [...new Set(items)];
  return {
    ...dataset,
    executions: dataset.executions.map((execution) => ({
      ...execution,
      resultIds: unique(execution.resultIds),
    })),
    suites: dataset.suites.map((suite) => ({
      ...suite,
      childSuiteIds: unique(suite.childSuiteIds),
      testCaseIds: unique(suite.testCaseIds),
    })),
  };
}

/**
 * Generates a standalone, offline HTML report from a framework-independent dataset.
 *
 * Output (inside `outputDir`): `index.html` with the report data embedded, `data/report.json`,
 * `assets/css/report.css`, `assets/js/report.js`, copied attachments, and `README.txt`.
 * The dataset is validated first; fatal problems throw `ReportValidationError`, while per-attachment
 * problems become warnings shown in the report. The input dataset is never modified.
 */
export async function generateReport(
  dataset: ReportDataset,
  options: GenerateReportOptions = {},
): Promise<GenerateReportResult> {
  const { baseDir: rawBaseDir, attachmentBodies, ...userConfig } = options;
  const baseDir = path.resolve(rawBaseDir ?? process.cwd());
  const config = resolveConfig(userConfig);

  const validation = validateReportDataset(dataset);
  if (!validation.valid) {
    throw new ReportValidationError(
      'Cannot generate the report because the dataset is invalid.',
      validation.errors,
    );
  }

  const conversion = toJsonCompatible(dataset, 'dataset');
  const prepared = prepareDataset(conversion.value as unknown as ReportDataset);

  const outputDir = path.resolve(baseDir, config.outputDir);
  const dashboard = await loadDashboardAssets();
  await prepareOutputDir(outputDir, config.report.cleanOutputDir, baseDir);

  const attachmentOutput = await processAttachments({
    results: prepared.results,
    outputDir,
    config: config.attachments,
    baseDir,
    ...(attachmentBodies !== undefined ? { bodies: attachmentBodies } : {}),
  });
  const finalDataset: ReportDataset = { ...prepared, results: attachmentOutput.results };
  const summary = computeReportSummary(finalDataset, attachmentOutput.assets);
  const warnings = [...validation.warnings, ...conversion.issues, ...attachmentOutput.warnings];

  const document: ReportDocument = {
    format: REPORT_DOCUMENT_FORMAT,
    schemaVersion: finalDataset.metadata.schemaVersion,
    generator: {
      name: 'reportwright',
      version: REPORTWRIGHT_VERSION,
      generatedAt: new Date().toISOString(),
    },
    settings: {
      title: options.title ?? finalDataset.metadata.reportTitle,
      theme: config.theme,
      includePassedTests: config.report.includePassedTests,
    },
    dataset: finalDataset,
    assets: attachmentOutput.assets,
    summary,
    failureGroups: computeFailureGroups(finalDataset),
    warnings,
  };

  const json = serializeReportDocument(document);
  const indexHtmlPath = path.join(outputDir, 'index.html');
  const dataJsonPath = path.join(outputDir, 'data', 'report.json');

  await Promise.all([
    fs.mkdir(path.join(outputDir, 'data'), { recursive: true }),
    fs.mkdir(path.join(outputDir, 'assets', 'css'), { recursive: true }),
    fs.mkdir(path.join(outputDir, 'assets', 'js'), { recursive: true }),
  ]);
  await Promise.all([
    fs.writeFile(dataJsonPath, json, 'utf8'),
    fs.writeFile(path.join(outputDir, 'assets', 'css', 'report.css'), dashboard.styles, 'utf8'),
    fs.writeFile(path.join(outputDir, 'assets', 'js', 'report.js'), dashboard.script, 'utf8'),
    fs.writeFile(path.join(outputDir, 'README.txt'), REPORT_README, 'utf8'),
    fs.writeFile(
      path.join(outputDir, OUTPUT_MARKER),
      `${JSON.stringify({ generator: 'reportwright', version: REPORTWRIGHT_VERSION })}\n`,
      'utf8',
    ),
    fs.writeFile(
      indexHtmlPath,
      renderIndexHtml({
        title: document.settings.title,
        theme: config.theme,
        generatorVersion: REPORTWRIGHT_VERSION,
        escapedDataJson: escapeJsonForHtml(json),
      }),
      'utf8',
    ),
  ]);

  return { outputDir, indexHtmlPath, dataJsonPath, warnings, summary };
}
