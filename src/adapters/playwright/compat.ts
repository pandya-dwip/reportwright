import type {
  FullConfig,
  Suite,
  TestCase,
  TestError,
  TestResult,
  TestStep,
} from '@playwright/test/reporter';

/*
 * Reporter API members newer than Playwright 1.40, the minimum supported version (peer range
 * `>=1.40.0`). The current typings declare them as always present, but older Playwright versions
 * do not set them. Each helper reads its member through a structural view with the member
 * optional: assigning a Playwright object to that view needs no cast, compiles against both the
 * 1.40 and the current typings (CI type-checks against 1.40), and forces the fallback below.
 * Versions are where the member first appears in Playwright's published typings.
 */

/**
 * `T` with the members of `V` optional. Holds for every Playwright version from 1.40 on, whether
 * or not that version's typings declare the members, so a Playwright object assigns to it as is.
 */
type Since<T, V> = Omit<T, keyof V> & Partial<V>;

export type PlaywrightSuiteType = 'root' | 'project' | 'file' | 'describe';

export interface PlaywrightAnnotation {
  readonly type: string;
  readonly description?: string;
}

/** A configured project: `FullProject` is exported by `@playwright/test/reporter` only from 1.43. */
export type PlaywrightProject = FullConfig['projects'][number];

/** Worker details passed to `onError` from 1.60 (`WorkerInfo`, exported from 1.60). */
export interface PlaywrightErrorWorkerInfo {
  readonly workerIndex?: number;
  readonly parallelIndex?: number;
  readonly project?: { readonly name: string };
}

/**
 * `Suite.type` (1.44). Earlier versions: derived from the depth, which has always been
 * root > project > file > describe (nested describes are deeper).
 */
export function suiteType(suite: Suite): PlaywrightSuiteType {
  const view: Since<Suite, { readonly type: PlaywrightSuiteType }> = suite;
  if (view.type !== undefined) {
    return view.type;
  }
  let depth = 0;
  for (let parent = suite.parent; parent !== undefined; parent = parent.parent) {
    depth += 1;
  }
  return depth === 0 ? 'root' : depth === 1 ? 'project' : depth === 2 ? 'file' : 'describe';
}

/**
 * `TestCase.tags` (1.42). Earlier versions only had tags in titles, so they are read the way
 * 1.42+ does: every `@` token of the enclosing describe titles (outermost first), then of the
 * test title.
 */
export function testTags(test: TestCase): readonly string[] {
  const view: Since<TestCase, { readonly tags: readonly string[] }> = test;
  if (view.tags !== undefined) {
    return view.tags;
  }
  const titles: string[] = [test.title];
  for (let suite: Suite | undefined = test.parent; suite !== undefined; suite = suite.parent) {
    if (suiteType(suite) === 'describe') {
      titles.unshift(suite.title);
    }
  }
  return titles.flatMap((title) => title.match(/@\S+/g) ?? []);
}

/**
 * `TestResult.annotations` (1.52): the annotations of that attempt. Before 1.52 Playwright copies
 * the finished attempt's annotations onto `TestCase.annotations` before `onTestEnd`, so read there
 * during `onTestEnd` they are the same list.
 */
export function resultAnnotations(
  result: TestResult,
  test: TestCase,
): readonly PlaywrightAnnotation[] {
  const view: Since<TestResult, { readonly annotations: readonly PlaywrightAnnotation[] }> = result;
  return view.annotations ?? test.annotations;
}

/** `TestError.cause` (1.49). */
export function errorCause(error: TestError): TestError | undefined {
  const view: Since<TestError, { readonly cause: TestError }> = error;
  return view.cause;
}

/** `TestStep.subtitle` (1.63). */
export function stepSubtitle(step: TestStep): string | undefined {
  const view: Since<TestStep, { readonly subtitle: string }> = step;
  return typeof view.subtitle === 'string' && view.subtitle.length > 0 ? view.subtitle : undefined;
}

/** `FullConfig.tags` (1.57): tags from the configuration. */
export function configTags(config: FullConfig): readonly string[] {
  const view: Since<FullConfig, { readonly tags: readonly string[] }> = config;
  return view.tags ?? [];
}

/**
 * `FullConfig.filteredProjects` (1.64): the projects selected for this run. Earlier versions do
 * not say which projects were selected, so every configured project is returned.
 */
export function activeProjects(config: FullConfig): readonly PlaywrightProject[] {
  const view: Since<FullConfig, { readonly filteredProjects: readonly PlaywrightProject[] }> =
    config;
  return view.filteredProjects !== undefined && view.filteredProjects.length > 0
    ? view.filteredProjects
    : config.projects;
}
