import type { FullConfig, FullResult, Suite } from '@playwright/test/reporter';

import type {
  DiscoveryAdapterInput,
  DiscoveryAdapterResult,
  ExecutionAdapterInput,
  ExecutionAdapterResult,
  TestFrameworkAdapter,
} from '../../core/adapters/types.js';
import { REPORTWRIGHT_VERSION } from '../../core/version.js';
import { playwrightDiscoveryAdapter } from '../../discovery/adapters/playwright.js';
import { discoverTests } from '../../discovery/discover.js';
import type { AdapterRegistry } from '../registry/adapter-registry.js';
import { PlaywrightCollector } from './collector.js';
import type { PlaywrightGlobalError } from './types.js';

/**
 * Expected `rawData` payload shape when calling `playwrightAdapter.execution.normalizeExecution(...)`.
 */
export interface PlaywrightExecutionSnapshot {
  readonly config: FullConfig;
  readonly suite: Suite;
  readonly fullResult?: FullResult;
  readonly globalErrors?: readonly PlaywrightGlobalError[];
}

function isPlaywrightExecutionSnapshot(rawData: unknown): rawData is PlaywrightExecutionSnapshot {
  if (typeof rawData !== 'object' || rawData === null) {
    return false;
  }
  const candidate = rawData as {
    config?: unknown;
    suite?: { allTests?: unknown } | null;
  };
  return (
    typeof candidate.config === 'object' &&
    candidate.config !== null &&
    typeof candidate.suite === 'object' &&
    candidate.suite !== null &&
    typeof candidate.suite.allTests === 'function'
  );
}

/**
 * Official Playwright adapter implementing ReportWright's `TestFrameworkAdapter` contract:
 * execution-result normalization and static discovery of JavaScript/TypeScript test files.
 */
export const playwrightAdapter: TestFrameworkAdapter = Object.freeze({
  id: 'playwright',
  name: 'Playwright Test',
  languages: Object.freeze(['typescript', 'javascript'] as const),
  version: REPORTWRIGHT_VERSION,
  capabilities: Object.freeze({
    supportsDiscovery: true,
    supportsExecution: true,
  }),
  discovery: Object.freeze({
    discover(input: DiscoveryAdapterInput): Promise<DiscoveryAdapterResult> {
      return discoverTests({
        ...input.config,
        discovery: { ...input.config.discovery, rootDir: input.rootDir },
        baseDir: input.rootDir,
        discoveryAdapters: [playwrightDiscoveryAdapter],
      });
    },
  }),
  execution: Object.freeze({
    normalizeExecution(input: ExecutionAdapterInput): ExecutionAdapterResult {
      if (!isPlaywrightExecutionSnapshot(input.rawData)) {
        throw new TypeError(
          'Invalid Playwright execution snapshot: expected rawData with Playwright FullConfig and Suite.',
        );
      }

      const collector = new PlaywrightCollector({
        config: input.config,
        packageVersion: REPORTWRIGHT_VERSION,
        executionId: input.executionId,
      });

      const snapshot = input.rawData;
      collector.onBegin(snapshot.config, snapshot.suite);

      for (const pwTest of snapshot.suite.allTests()) {
        for (const pwResult of pwTest.results) {
          collector.onTestEnd(pwTest, pwResult);
        }
      }

      const dataset = collector.finalize(snapshot.fullResult);

      return {
        execution: dataset.execution,
        testCases: dataset.testCases,
        suites: dataset.suites,
        results: dataset.results,
      };
    },
  }),
});

/**
 * Explicitly registers the Playwright adapter on the given `AdapterRegistry`.
 */
export function registerPlaywrightAdapter(registry: AdapterRegistry): void {
  registry.register(playwrightAdapter);
}
