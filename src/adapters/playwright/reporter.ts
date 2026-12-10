import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestError,
  TestResult,
  TestStep,
  WorkerInfo,
} from '@playwright/test/reporter';

import { resolveConfig } from '../../core/config/resolve.js';
import type { ReportWrightConfig, ReportWrightUserConfig } from '../../core/config/types.js';
import { registerPlaywrightAdapter, REPORTWRIGHT_VERSION } from './adapter.js';
import { PlaywrightCollector } from './collector.js';
import type { PlaywrightExecutionDataset, PlaywrightReporterOptions } from './types.js';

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

  onBegin(config: FullConfig, suite: Suite): void {
    this.collector?.onBegin(config, suite);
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

  onError(error: TestError, workerInfo?: WorkerInfo): void {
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

    if (!this.completionDelivered && this.onComplete !== undefined) {
      this.completionDelivered = true;
      await this.onComplete(this.finalizedDataset);
    }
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
