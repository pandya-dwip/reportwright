import { describe, expect, it } from 'vitest';

import {
  AdapterNotFoundError,
  createAdapterRegistry,
  DuplicateAdapterError,
  InvalidAdapterError,
  type TestFrameworkAdapter,
} from '../../../src/index.js';

function createDiscoveryOnlyAdapter(): TestFrameworkAdapter {
  return {
    id: 'custom-discovery',
    name: 'Custom Discovery Adapter',
    languages: ['python'],
    version: '1.0.0',
    capabilities: {
      supportsDiscovery: true,
      supportsExecution: false,
    },
    discovery: {
      discover: () => ({ testCases: [], suites: [] }),
    },
  };
}

function createExecutionOnlyAdapter(): TestFrameworkAdapter {
  return {
    id: 'junit',
    name: 'JUnit',
    languages: ['java'],
    capabilities: {
      supportsDiscovery: false,
      supportsExecution: true,
    },
    execution: {
      normalizeExecution: (input) => ({
        execution: {
          id: input.executionId,
          projectName: input.config.projectName,
          reportTitle: input.config.title,
          startedAt: '2026-12-10T08:00:00.000Z',
          operatingSystem: { platform: 'linux' },
          runtime: { name: 'jvm', version: '21' },
          framework: { id: 'junit', name: 'JUnit' },
          resultIds: [],
        },
        testCases: [],
        suites: [],
        results: [],
      }),
    },
  };
}

function createFullAdapter(): TestFrameworkAdapter {
  return {
    id: 'playwright',
    name: 'Playwright Test',
    languages: ['typescript', 'javascript'],
    version: '1.0.0',
    capabilities: {
      supportsDiscovery: true,
      supportsExecution: true,
    },
    discovery: {
      discover: () => ({ testCases: [], suites: [] }),
    },
    execution: {
      normalizeExecution: (input) => ({
        execution: {
          id: input.executionId,
          projectName: input.config.projectName,
          reportTitle: input.config.title,
          startedAt: '2026-12-10T08:00:00.000Z',
          operatingSystem: { platform: 'linux' },
          runtime: { name: 'node', version: '24' },
          framework: { id: 'playwright', name: 'Playwright Test' },
          resultIds: [],
        },
        testCases: [],
        suites: [],
        results: [],
      }),
    },
  };
}

describe('Framework adapter registry', () => {
  it('registers, retrieves, checks, and lists adapters explicitly', () => {
    const registry = createAdapterRegistry();
    const discoveryOnly = createDiscoveryOnlyAdapter();
    const executionOnly = createExecutionOnlyAdapter();

    expect(registry.list()).toEqual([]);
    expect(registry.has('playwright')).toBe(false);

    registry.register(discoveryOnly);
    registry.register(executionOnly);

    expect(registry.has('custom-discovery')).toBe(true);
    expect(registry.has('junit')).toBe(true);
    expect(registry.get('custom-discovery')).toBe(discoveryOnly);
    expect(registry.getOrThrow('junit')).toBe(executionOnly);
    expect(registry.list()).toEqual([discoveryOnly, executionOnly]);
    expect(registry.listIds()).toEqual(['custom-discovery', 'junit']);
  });

  it('returns undefined for unknown adapters on get() and throws AdapterNotFoundError on getOrThrow()', () => {
    const registry = createAdapterRegistry();

    expect(registry.get('pytest')).toBeUndefined();
    expect(() => registry.getOrThrow('pytest')).toThrowError(AdapterNotFoundError);
  });

  it('rejects duplicate registrations for the same framework ID', () => {
    const registry = createAdapterRegistry();
    registry.register(createFullAdapter());

    expect(() => {
      registry.register(createFullAdapter());
    }).toThrowError(DuplicateAdapterError);
  });

  it('filters adapters by independent discovery and execution capabilities', () => {
    const registry = createAdapterRegistry();
    const discoveryOnly = createDiscoveryOnlyAdapter();
    const executionOnly = createExecutionOnlyAdapter();
    const fullAdapter = createFullAdapter();

    registry.register(discoveryOnly);
    registry.register(executionOnly);
    registry.register(fullAdapter);

    expect(registry.listByCapability('discovery')).toEqual([discoveryOnly, fullAdapter]);
    expect(registry.listByCapability('execution')).toEqual([executionOnly, fullAdapter]);
  });

  it('rejects inconsistent capability declarations and invalid adapter metadata', () => {
    const registry = createAdapterRegistry();

    const missingDiscoveryImpl: TestFrameworkAdapter = {
      id: 'broken-discovery',
      name: 'Broken Discovery',
      languages: ['typescript'],
      capabilities: { supportsDiscovery: true, supportsExecution: false },
    };

    const executionAdapter = createExecutionOnlyAdapter();
    const unexpectedExecutionImpl: TestFrameworkAdapter = {
      id: 'mismatched-execution',
      name: 'Mismatched Execution',
      languages: ['typescript'],
      capabilities: { supportsDiscovery: false, supportsExecution: false },
      ...(executionAdapter.execution !== undefined
        ? { execution: executionAdapter.execution }
        : {}),
    };

    const emptyLanguages: TestFrameworkAdapter = {
      id: 'no-lang',
      name: 'No Lang',
      languages: [],
      capabilities: { supportsDiscovery: false, supportsExecution: false },
    };

    expect(() => {
      registry.register(missingDiscoveryImpl);
    }).toThrowError(InvalidAdapterError);
    expect(() => {
      registry.register(unexpectedExecutionImpl);
    }).toThrowError(InvalidAdapterError);
    expect(() => {
      registry.register(emptyLanguages);
    }).toThrowError(InvalidAdapterError);
  });
});
