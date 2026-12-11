import fs from 'node:fs';
import path from 'node:path';

import type {
  DiscoveryAdapterInput,
  DiscoveryAdapterResult,
  ExecutionAdapterInput,
  ExecutionAdapterResult,
  TestFrameworkAdapter,
} from '../../core/adapters/types.js';
import { normalizeRelativePath } from '../../core/identity/normalize-path.js';
import { REPORTWRIGHT_VERSION } from '../../core/version.js';
import { pytestDiscoveryAdapter } from '../../discovery/adapters/pytest.js';
import { discoverTests } from '../../discovery/discover.js';
import { isInside } from '../../discovery/scanner.js';
import type { AdapterRegistry } from '../registry/adapter-registry.js';
import { convertPytestJUnit } from './junit.js';

/** `rawData` for `pytestAdapter.execution.normalizeExecution()`. */
export interface PytestJUnitSnapshot {
  /** JUnit XML written by `pytest --junitxml=...`. */
  readonly junitXml: string;
  /** pytest's rootdir, used to map xunit2 class paths to files. */
  readonly rootDir?: string;
}

function toSnapshot(rawData: unknown): PytestJUnitSnapshot {
  if (typeof rawData === 'string') {
    return { junitXml: rawData };
  }
  if (
    typeof rawData === 'object' &&
    rawData !== null &&
    typeof (rawData as { junitXml?: unknown }).junitXml === 'string'
  ) {
    return rawData as PytestJUnitSnapshot;
  }
  throw new TypeError('Invalid pytest execution data: expected JUnit XML text or { junitXml }.');
}

/**
 * pytest adapter: static discovery of Python test files and import of pytest's JUnit XML report.
 * It never runs pytest or imports project code.
 */
export const pytestAdapter: TestFrameworkAdapter = Object.freeze({
  id: 'pytest',
  name: 'pytest',
  languages: Object.freeze(['python'] as const),
  version: REPORTWRIGHT_VERSION,
  capabilities: Object.freeze({ supportsDiscovery: true, supportsExecution: true }),
  discovery: Object.freeze({
    discover(input: DiscoveryAdapterInput): Promise<DiscoveryAdapterResult> {
      return discoverTests({
        ...input.config,
        discovery: { ...input.config.discovery, rootDir: input.rootDir },
        baseDir: input.rootDir,
        discoveryAdapters: [pytestDiscoveryAdapter],
      });
    },
  }),
  execution: Object.freeze({
    normalizeExecution(input: ExecutionAdapterInput): ExecutionAdapterResult {
      const snapshot = toSnapshot(input.rawData);
      const rootDir = snapshot.rootDir !== undefined ? path.resolve(snapshot.rootDir) : undefined;
      const data = convertPytestJUnit(snapshot.junitXml, {
        config: input.config,
        executionId: input.executionId,
        fallbackTimestamp: new Date().toISOString(),
        isFile: (relativeFilePath) => {
          if (rootDir === undefined) {
            return false;
          }
          try {
            const absolute = path.join(rootDir, normalizeRelativePath(relativeFilePath));
            return isInside(rootDir, absolute) && fs.statSync(absolute).isFile();
          } catch {
            return false;
          }
        },
      });
      return {
        execution: data.execution,
        testCases: data.testCases,
        suites: data.suites,
        results: data.results,
      };
    },
  }),
});

/** Explicitly registers the pytest adapter on the given `AdapterRegistry`. */
export function registerPytestAdapter(registry: AdapterRegistry): void {
  registry.register(pytestAdapter);
}
