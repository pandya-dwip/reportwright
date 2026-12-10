import type { FrameworkId } from '../../core/models/common.js';

/**
 * Error thrown when attempting to register an adapter with a framework ID that is already registered.
 */
export class DuplicateAdapterError extends Error {
  readonly frameworkId: FrameworkId;

  constructor(frameworkId: FrameworkId) {
    super(`Framework adapter "${frameworkId}" is already registered.`);
    this.name = 'DuplicateAdapterError';
    this.frameworkId = frameworkId;
  }
}

/**
 * Error thrown when looking up a required framework adapter that has not been registered.
 */
export class AdapterNotFoundError extends Error {
  readonly frameworkId: FrameworkId;

  constructor(frameworkId: FrameworkId) {
    super(`Framework adapter "${frameworkId}" is not registered.`);
    this.name = 'AdapterNotFoundError';
    this.frameworkId = frameworkId;
  }
}

/**
 * Error thrown when an adapter definition violates registry contract invariants.
 */
export class InvalidAdapterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAdapterError';
  }
}
