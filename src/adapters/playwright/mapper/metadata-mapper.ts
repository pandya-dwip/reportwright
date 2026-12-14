import os from 'node:os';
import type { FullConfig, FullResult } from '@playwright/test/reporter';

import type { ReportWrightConfig } from '../../../core/config/types.js';
import type {
  BrowserInfo,
  EnvironmentInfo,
  ExecutionMetadata,
  FrameworkInfo,
  OperatingSystemInfo,
  RuntimeInfo,
} from '../../../core/models/common.js';
import type { TestExecution } from '../../../core/models/test-execution.js';
import { normalizeDurationMs } from '../../../core/normalization/duration.js';
import { normalizeTimestamp } from '../../../core/normalization/timestamp.js';
import {
  activeProjects as selectedProjects,
  configTags,
  type PlaywrightProject,
} from '../compat.js';

/**
 * Extracts explicit browser metadata from a Playwright `FullProject` without
 * guessing or inferring browser names from `project.name`.
 */
export function extractBrowserInfoFromProject(
  project: PlaywrightProject | undefined,
): BrowserInfo | undefined {
  if (project === undefined) {
    return undefined;
  }

  const use = project.use as {
    browserName?: unknown;
    defaultBrowserType?: unknown;
    channel?: unknown;
    headless?: unknown;
  };

  const nameCandidate =
    typeof use.browserName === 'string' && use.browserName.trim().length > 0
      ? use.browserName.trim()
      : typeof use.defaultBrowserType === 'string' && use.defaultBrowserType.trim().length > 0
        ? use.defaultBrowserType.trim()
        : undefined;

  if (nameCandidate === undefined) {
    return undefined;
  }

  const channel =
    typeof use.channel === 'string' && use.channel.trim().length > 0
      ? use.channel.trim()
      : undefined;
  const headless = typeof use.headless === 'boolean' ? use.headless : undefined;

  return {
    name: nameCandidate,
    ...(channel !== undefined ? { channel } : {}),
    ...(headless !== undefined ? { headless } : {}),
  };
}

export function collectOperatingSystemInfo(): OperatingSystemInfo {
  return {
    platform: process.platform,
    release: os.release(),
    arch: process.arch,
  };
}

export function collectRuntimeInfo(): RuntimeInfo {
  return {
    name: 'node',
    version: process.version.replace(/^v/, ''),
  };
}

export function collectEnvironmentInfo(): EnvironmentInfo | undefined {
  const isCi =
    process.env.CI !== undefined && process.env.CI.length > 0 && process.env.CI !== 'false';
  const branch =
    process.env.GITHUB_REF_NAME ?? process.env.CI_COMMIT_REF_NAME ?? process.env.GIT_BRANCH;
  const commitSha = process.env.GITHUB_SHA ?? process.env.CI_COMMIT_SHA;
  const ciProvider = process.env.GITHUB_ACTIONS === 'true' ? 'GitHub Actions' : undefined;

  if (!isCi && branch === undefined && commitSha === undefined && ciProvider === undefined) {
    return undefined;
  }

  return {
    ...(isCi ? { ci: true, name: 'ci' } : {}),
    ...(ciProvider !== undefined ? { ciProvider } : {}),
    ...(branch !== undefined ? { branch } : {}),
    ...(commitSha !== undefined ? { commitSha } : {}),
  };
}

function deduplicateBrowsers(projects: readonly PlaywrightProject[]): readonly BrowserInfo[] {
  const seen = new Map<string, BrowserInfo>();
  for (const project of projects) {
    const info = extractBrowserInfoFromProject(project);
    if (info === undefined) {
      continue;
    }
    const key = `${info.name}|${info.channel ?? ''}|${String(info.headless ?? '')}`;
    if (!seen.has(key)) {
      seen.set(key, info);
    }
  }
  return [...seen.values()];
}

export interface BuildExecutionParams {
  readonly executionId: string;
  readonly reportConfig: ReportWrightConfig;
  readonly pwConfig: FullConfig | undefined;
  readonly startedAt: string;
  readonly fullResult: FullResult | undefined;
  readonly resultIds: readonly string[];
  readonly totalTests: number;
}

/**
 * Builds the normalized `TestExecution` record from Playwright's `FullConfig` and `FullResult`.
 */
export function buildPlaywrightExecution(params: BuildExecutionParams): TestExecution {
  const { executionId, reportConfig, pwConfig, fullResult, resultIds, totalTests } = params;

  const activeProjects = pwConfig !== undefined ? selectedProjects(pwConfig) : [];

  const projectNames = activeProjects
    .map((project) => project.name)
    .filter((name) => name.trim().length > 0);

  const browsers = deduplicateBrowsers(activeProjects);
  const primaryBrowser = browsers.length === 1 ? browsers[0] : undefined;

  const startIso =
    fullResult?.startTime instanceof Date && !Number.isNaN(fullResult.startTime.getTime())
      ? normalizeTimestamp(fullResult.startTime)
      : params.startedAt;

  const durationMs =
    fullResult !== undefined &&
    typeof fullResult.duration === 'number' &&
    Number.isFinite(fullResult.duration)
      ? normalizeDurationMs(Math.max(0, fullResult.duration), 'ms')
      : undefined;

  const finishedAt =
    durationMs !== undefined ? normalizeTimestamp(Date.parse(startIso) + durationMs) : undefined;

  const framework: FrameworkInfo = {
    id: 'playwright',
    name: 'Playwright Test',
    ...(pwConfig?.version !== undefined && pwConfig.version.length > 0
      ? { version: pwConfig.version }
      : {}),
  };

  const maxRetries = activeProjects.reduce<number | undefined>((max, project) => {
    if (typeof project.retries !== 'number') {
      return max;
    }
    return max === undefined ? project.retries : Math.max(max, project.retries);
  }, undefined);

  const metadata: ExecutionMetadata | undefined =
    pwConfig !== undefined
      ? {
          workers: pwConfig.workers,
          ...(maxRetries !== undefined ? { maxRetries } : {}),
          ...(pwConfig.shard !== null
            ? {
                shard: {
                  current: pwConfig.shard.current,
                  total: pwConfig.shard.total,
                },
              }
            : {}),
          ...(configTags(pwConfig).length > 0 ? { tags: [...configTags(pwConfig)] } : {}),
          metadata: {
            fullyParallel: pwConfig.fullyParallel,
            totalDiscoveredTests: totalTests,
          },
        }
      : undefined;

  const environment = collectEnvironmentInfo();

  return {
    id: executionId,
    projectName: reportConfig.projectName,
    ...(projectNames.length > 0 ? { projects: projectNames } : {}),
    reportTitle: reportConfig.title,
    startedAt: startIso,
    ...(finishedAt !== undefined ? { finishedAt } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(environment !== undefined ? { environment } : {}),
    operatingSystem: collectOperatingSystemInfo(),
    runtime: collectRuntimeInfo(),
    ...(primaryBrowser !== undefined ? { browser: primaryBrowser } : {}),
    ...(browsers.length > 0 ? { browsers } : {}),
    framework,
    ...(metadata !== undefined ? { metadata } : {}),
    resultIds: [...resultIds],
  };
}
