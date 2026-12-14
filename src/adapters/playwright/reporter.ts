import path from 'node:path';
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestError,
  TestResult,
  TestStep,
} from '@playwright/test/reporter';

import { resolveConfig } from '../../core/config/resolve.js';
import type { ReportWrightConfig, ReportWrightUserConfig } from '../../core/config/types.js';
import type { ReportDataset } from '../../core/models/report-dataset.js';
import { REPORTWRIGHT_VERSION } from '../../core/version.js';
import { playwrightDiscoveryAdapter } from '../../discovery/adapters/playwright.js';
import { discoverTests } from '../../discovery/discover.js';
import { mergeDiscoveryResult } from '../../discovery/merge.js';
import type { DiscoveryResult } from '../../discovery/types.js';
import { generateReport } from '../../generator/generate.js';
import type { GenerateReportResult } from '../../generator/types.js';
import { registerPlaywrightAdapter } from './adapter.js';
import { PlaywrightCollector } from './collector.js';
import type { PlaywrightExecutionDataset, PlaywrightReporterOptions } from './types.js';
import type { PlaywrightErrorWorkerInfo } from './compat.js';

function extractUserConfig(options: PlaywrightReporterOptions): ReportWrightUserConfig {
  return {
    ...(options.title !== undefined ? { title: options.title } : {}),
    ...(options.projectName !== undefined ? { projectName: options.projectName } : {}),
    ...(options.outputDir !== undefined ? { outputDir: options.outputDir } : {}),
    ...(options.theme !== undefined ? { theme: options.theme } : {}),
    ...(options.adapter !== undefined ? { adapter: options.adapter } : {}),
    ...(options.adapters !== undefined ? { adapters: options.adapters } : {}),
    ...(options.report !== undefined ? { report: options.report } : {}),
    ...(options.attachments !== undefined ? { attachments: options.attachments } : {}),
    ...(options.discovery !== undefined ? { discovery: options.discovery } : {}),
    ...(options.exclude !== undefined ? { exclude: options.exclude } : {}),
    ...(options.adapterOptions !== undefined ? { adapterOptions: options.adapterOptions } : {}),
  };
}

/**
 * Official Playwright Test `Reporter` implementation for ReportWright.
 * Collects Playwright lifecycle events and maps them into framework-independent
 * ReportWright core domain models in memory.
 */
export class ReportWrightPlaywrightReporter implements Reporter {
  private readonly enabled: boolean;
  private readonly config: ReportWrightConfig;
  private readonly onComplete: PlaywrightReporterOptions['onComplete'];
  private readonly collector: PlaywrightCollector | undefined;

  private finalizedDataset: PlaywrightExecutionDataset | undefined;
  private completionDelivered = false;
  private reportAttempted = false;
  private reportResult: GenerateReportResult | undefined;
  private reportError: unknown;
  private configDir = process.cwd();
  private discovery: Promise<DiscoveryResult | undefined> | undefined;
  private discoveryResult: DiscoveryResult | undefined;
  private discoveryError: unknown;

  constructor(options: PlaywrightReporterOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.config = resolveConfig(extractUserConfig(options));
    this.onComplete = options.onComplete;

    if (options.registry !== undefined && !options.registry.has('playwright')) {
      registerPlaywrightAdapter(options.registry);
    }

    if (this.enabled) {
      this.collector = new PlaywrightCollector({
        config: this.config,
        packageVersion: REPORTWRIGHT_VERSION,
        ...(options.executionId !== undefined ? { executionId: options.executionId } : {}),
        ...(options.reportId !== undefined ? { reportId: options.reportId } : {}),
      });
    }
  }

  /**
   * Returns `false` so Playwright keeps standard terminal reporters active alongside ReportWright.
   */
  printsToStdio(): boolean {
    return false;
  }

  /**
   * Returns the resolved, validated ReportWright configuration used by this reporter instance.
   */
  getConfig(): ReportWrightConfig {
    return this.config;
  }

  /**
   * Returns whether ReportWright event collection is enabled for this reporter instance.
   */
  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Returns `true` once the run has been finalized and an immutable dataset snapshot exists.
   */
  isFinalized(): boolean {
    return this.finalizedDataset !== undefined;
  }

  /**
   * Returns the collected `PlaywrightExecutionDataset`, or `undefined` if not yet finalized or disabled.
   */
  getDataset(): PlaywrightExecutionDataset | undefined {
    return this.finalizedDataset;
  }

  /**
   * Returns the generated HTML report's location and summary, or `undefined` when report generation
   * is disabled, has not run yet, or failed (see `getReportError()`).
   */
  getReportResult(): GenerateReportResult | undefined {
    return this.reportResult;
  }

  /** Returns the error that stopped report generation, if any. */
  getReportError(): unknown {
    return this.reportError;
  }

  /**
   * Returns the static discovery result merged into the report, or `undefined` when discovery is
   * disabled (`discovery.enabled` or `report.enabled` is `false`), has not finished, or failed.
   */
  getDiscoveryResult(): DiscoveryResult | undefined {
    return this.discoveryResult;
  }

  onBegin(config: FullConfig, suite: Suite): void {
    if (config.configFile !== undefined) {
      this.configDir = path.dirname(config.configFile);
    }
    this.collector?.onBegin(config, suite);
    if (
      this.collector !== undefined &&
      this.config.report.enabled &&
      this.config.discovery.enabled
    ) {
      // Scan while the tests run; the result is awaited before the report is generated.
      this.discovery = discoverTests({
        ...this.config,
        discovery: {
          ...this.config.discovery,
          rootDir: this.collector.getRootDir() ?? this.configDir,
        },
        baseDir: this.configDir,
        // Only Playwright tests can be executed by this run; other frameworks on request.
        ...(this.config.discovery.frameworks === undefined
          ? { discoveryAdapters: [playwrightDiscoveryAdapter] }
          : {}),
      }).then(
        (result) => (this.discoveryResult = result),
        (error: unknown) => {
          this.discoveryError = error;
          return undefined;
        },
      );
    }
  }

  onTestBegin(test: TestCase, result: TestResult): void {
    this.collector?.onTestBegin(test, result);
  }

  onStepBegin(test: TestCase, result: TestResult, step: TestStep): void {
    this.collector?.onStepBegin(test, result, step);
  }

  onStepEnd(): void {
    this.collector?.onStepEnd();
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    this.collector?.onTestEnd(test, result);
  }

  onError(error: TestError, workerInfo?: PlaywrightErrorWorkerInfo): void {
    this.collector?.onError(error, workerInfo);
  }

  async onEnd(result: FullResult): Promise<void> {
    await this.finalizeRun(result);
  }

  async onExit(): Promise<void> {
    await this.finalizeRun(undefined);
  }

  private async finalizeRun(fullResult: FullResult | undefined): Promise<void> {
    if (!this.enabled || this.collector === undefined) {
      return;
    }

    this.finalizedDataset ??= this.collector.finalize(fullResult);

    if (!this.reportAttempted && this.config.report.enabled) {
      this.reportAttempted = true;
      try {
        this.reportResult = await generateReport(await this.withDiscovery(this.finalizedDataset), {
          ...this.config,
          baseDir: this.configDir,
          attachmentBodies: this.collector.getAttachmentBodies(),
        });
        console.log(`\nReportWright report: ${this.reportResult.indexHtmlPath}\n`);
      } catch (error) {
        // Report problems must never fail the test run; the error stays available for inspection.
        this.reportError = error;
        console.error(
          `ReportWright: report generation failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    if (!this.completionDelivered && this.onComplete !== undefined) {
      this.completionDelivered = true;
      await this.onComplete(this.finalizedDataset);
    }
  }

  /** Execution data plus static discovery; a discovery failure never drops execution results. */
  private async withDiscovery(dataset: ReportDataset): Promise<ReportDataset> {
    if (this.discovery === undefined) {
      return dataset;
    }
    const discovery = await this.discovery;
    if (discovery !== undefined) {
      return mergeDiscoveryResult(dataset, discovery);
    }
    const message = `Static test discovery failed: ${this.discoveryError instanceof Error ? this.discoveryError.message : String(this.discoveryError)}`;
    console.warn(`ReportWright: ${message}`);
    return {
      ...dataset,
      diagnostics: [
        ...(dataset.diagnostics ?? []),
        { code: 'DISCOVERY_FAILED', message, timestamp: new Date().toISOString() },
      ],
    };
  }
}

/**
 * Factory helper for creating a configured `ReportWrightPlaywrightReporter` instance.
 */
export function createPlaywrightReporter(
  options?: PlaywrightReporterOptions,
): ReportWrightPlaywrightReporter {
  return new ReportWrightPlaywrightReporter(options);
}

export default ReportWrightPlaywrightReporter;
