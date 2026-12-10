import type { TestFrameworkAdapter } from '../../core/adapters/types.js';
import type { FrameworkId } from '../../core/models/common.js';
import { AdapterNotFoundError, DuplicateAdapterError, InvalidAdapterError } from './errors.js';

function validateAdapter(adapter: TestFrameworkAdapter): void {
  if (typeof adapter.id !== 'string' || adapter.id.trim().length === 0) {
    throw new InvalidAdapterError('Adapter "id" must be a non-empty string.');
  }

  if (adapter.id.trim() !== adapter.id) {
    throw new InvalidAdapterError(
      `Adapter "id" ("${adapter.id}") must not contain leading or trailing whitespace.`,
    );
  }

  if (typeof adapter.name !== 'string' || adapter.name.trim().length === 0) {
    throw new InvalidAdapterError(`Adapter "${adapter.id}" must declare a non-empty "name".`);
  }

  if (!Array.isArray(adapter.languages) || adapter.languages.length === 0) {
    throw new InvalidAdapterError(
      `Adapter "${adapter.id}" must declare at least one supported language.`,
    );
  }

  if (adapter.capabilities.supportsDiscovery && adapter.discovery === undefined) {
    throw new InvalidAdapterError(
      `Adapter "${adapter.id}" declares supportsDiscovery=true but does not provide a discovery implementation.`,
    );
  }

  if (!adapter.capabilities.supportsDiscovery && adapter.discovery !== undefined) {
    throw new InvalidAdapterError(
      `Adapter "${adapter.id}" provides a discovery implementation while declaring supportsDiscovery=false.`,
    );
  }

  if (adapter.capabilities.supportsExecution && adapter.execution === undefined) {
    throw new InvalidAdapterError(
      `Adapter "${adapter.id}" declares supportsExecution=true but does not provide an execution implementation.`,
    );
  }

  if (!adapter.capabilities.supportsExecution && adapter.execution !== undefined) {
    throw new InvalidAdapterError(
      `Adapter "${adapter.id}" provides an execution implementation while declaring supportsExecution=false.`,
    );
  }
}

/**
 * Explicit registry for framework adapters.
 * Does not perform dynamic package loading or automatic adapter instantiation.
 */
export class AdapterRegistry {
  private readonly adapters = new Map<FrameworkId, TestFrameworkAdapter>();

  /**
   * Registers a framework adapter.
   * Throws `InvalidAdapterError` if the adapter contract is inconsistent and
   * `DuplicateAdapterError` if an adapter for `adapter.id` is already registered.
   */
  register(adapter: TestFrameworkAdapter): void {
    validateAdapter(adapter);

    if (this.adapters.has(adapter.id)) {
      throw new DuplicateAdapterError(adapter.id);
    }

    this.adapters.set(adapter.id, adapter);
  }

  /**
   * Retrieves a registered adapter by framework ID, or `undefined` if not registered.
   */
  get(frameworkId: FrameworkId): TestFrameworkAdapter | undefined {
    return this.adapters.get(frameworkId);
  }

  /**
   * Retrieves a registered adapter by framework ID or throws `AdapterNotFoundError`.
   */
  getOrThrow(frameworkId: FrameworkId): TestFrameworkAdapter {
    const adapter = this.adapters.get(frameworkId);
    if (adapter === undefined) {
      throw new AdapterNotFoundError(frameworkId);
    }
    return adapter;
  }

  /**
   * Returns `true` if an adapter is registered for the given framework ID.
   */
  has(frameworkId: FrameworkId): boolean {
    return this.adapters.has(frameworkId);
  }

  /**
   * Returns a shallow-frozen list of all registered adapters in registration order.
   */
  list(): readonly TestFrameworkAdapter[] {
    return Object.freeze([...this.adapters.values()]);
  }

  /**
   * Returns a shallow-frozen list of all registered framework IDs in registration order.
   */
  listIds(): readonly FrameworkId[] {
    return Object.freeze([...this.adapters.keys()]);
  }

  /**
   * Returns registered adapters that declare support for the requested capability.
   */
  listByCapability(capability: 'discovery' | 'execution'): readonly TestFrameworkAdapter[] {
    const matches = [...this.adapters.values()].filter((adapter) =>
      capability === 'discovery'
        ? adapter.capabilities.supportsDiscovery
        : adapter.capabilities.supportsExecution,
    );
    return Object.freeze(matches);
  }
}

/**
 * Creates a new, empty `AdapterRegistry` instance.
 */
export function createAdapterRegistry(): AdapterRegistry {
  return new AdapterRegistry();
}
