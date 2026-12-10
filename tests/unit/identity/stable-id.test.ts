import { describe, expect, it } from 'vitest';

import {
  createCanonicalTestIdentity,
  createStableTestCaseId,
  normalizeRelativePath,
  type StableTestIdentityInput,
} from '../../../src/index.js';

describe('Stable test case identity', () => {
  it('normalizes Windows and POSIX relative paths deterministically', () => {
    expect(normalizeRelativePath('tests\\auth\\login.spec.ts')).toBe('tests/auth/login.spec.ts');
    expect(normalizeRelativePath('./tests/auth/../auth/login.spec.ts')).toBe(
      'tests/auth/login.spec.ts',
    );
    expect(normalizeRelativePath('tests//auth///login.spec.ts')).toBe('tests/auth/login.spec.ts');
  });

  it('rejects empty, absolute, and root-escaping paths', () => {
    expect(() => normalizeRelativePath('')).toThrow();
    expect(() => normalizeRelativePath('   ')).toThrow();
    expect(() => normalizeRelativePath('/Users/dev/project/tests/a.spec.ts')).toThrow();
    expect(() => normalizeRelativePath('C:\\repo\\tests\\a.spec.ts')).toThrow();
    expect(() => normalizeRelativePath('\\\\server\\share\\tests\\a.spec.ts')).toThrow();
    expect(() => normalizeRelativePath('../outside/a.spec.ts')).toThrow();
  });

  it('produces identical IDs across Windows and POSIX separators', () => {
    const windowsInput: StableTestIdentityInput = {
      framework: 'playwright',
      relativeFilePath: '.\\tests\\checkout\\payment.spec.ts',
      suiteHierarchy: ['Checkout', 'Card Payment'],
      fullTitle: 'Checkout > Card Payment > completes 3DS verification',
    };

    const posixInput: StableTestIdentityInput = {
      framework: 'playwright',
      relativeFilePath: 'tests/checkout/payment.spec.ts',
      suiteHierarchy: ['Checkout', 'Card Payment'],
      fullTitle: 'Checkout > Card Payment > completes 3DS verification',
    };

    expect(createCanonicalTestIdentity(windowsInput)).toBe(createCanonicalTestIdentity(posixInput));
    expect(createStableTestCaseId(windowsInput)).toBe(createStableTestCaseId(posixInput));
    expect(createStableTestCaseId(windowsInput)).toMatch(/^tc_[0-9a-f]{24}$/);
  });

  it('remains identical across browsers and executions because run metadata is excluded', () => {
    const run1Chromium: StableTestIdentityInput = {
      framework: 'playwright',
      relativeFilePath: 'tests/login.spec.ts',
      suiteHierarchy: ['Auth'],
      fullTitle: 'Auth > logs in successfully',
    };

    // Simulate a second execution on Firefox by computing the identity from the same test fields
    const run2Firefox: StableTestIdentityInput = {
      framework: 'playwright',
      relativeFilePath: 'tests/login.spec.ts',
      suiteHierarchy: ['Auth'],
      fullTitle: 'Auth > logs in successfully',
    };

    expect(createStableTestCaseId(run1Chromium)).toBe(createStableTestCaseId(run2Firefox));
  });

  it('produces distinct IDs for identical test titles in different files', () => {
    const fileAId = createStableTestCaseId({
      framework: 'playwright',
      relativeFilePath: 'tests/admin/users.spec.ts',
      suiteHierarchy: ['Users'],
      fullTitle: 'Users > creates record',
    });

    const fileBId = createStableTestCaseId({
      framework: 'playwright',
      relativeFilePath: 'tests/customer/users.spec.ts',
      suiteHierarchy: ['Users'],
      fullTitle: 'Users > creates record',
    });

    expect(fileAId).not.toBe(fileBId);
  });

  it('produces distinct IDs for identical test titles in different suite hierarchies', () => {
    const suiteAId = createStableTestCaseId({
      framework: 'playwright',
      relativeFilePath: 'tests/orders.spec.ts',
      suiteHierarchy: ['Orders', 'Guest Checkout'],
      fullTitle: 'submits order',
    });

    const suiteBId = createStableTestCaseId({
      framework: 'playwright',
      relativeFilePath: 'tests/orders.spec.ts',
      suiteHierarchy: ['Orders', 'Authenticated Checkout'],
      fullTitle: 'submits order',
    });

    expect(suiteAId).not.toBe(suiteBId);
  });

  it('supports optional sourceLocation as a disambiguator when duplicate titles exist', () => {
    const first = createStableTestCaseId({
      framework: 'playwright',
      relativeFilePath: 'tests/dup.spec.ts',
      suiteHierarchy: ['Dup'],
      fullTitle: 'Dup > behaves identically',
      sourceLocation: { line: 10, column: 3 },
    });

    const second = createStableTestCaseId({
      framework: 'playwright',
      relativeFilePath: 'tests/dup.spec.ts',
      suiteHierarchy: ['Dup'],
      fullTitle: 'Dup > behaves identically',
      sourceLocation: { line: 25, column: 3 },
    });

    expect(first).not.toBe(second);
  });

  it('produces distinct IDs across different frameworks for the same file and title', () => {
    const playwrightId = createStableTestCaseId({
      framework: 'playwright',
      relativeFilePath: 'tests/health.test.ts',
      suiteHierarchy: ['Health'],
      fullTitle: 'Health > returns ok',
    });

    const customFrameworkId = createStableTestCaseId({
      framework: 'pytest',
      relativeFilePath: 'tests/health.test.ts',
      suiteHierarchy: ['Health'],
      fullTitle: 'Health > returns ok',
    });

    expect(playwrightId).not.toBe(customFrameworkId);
  });
});
