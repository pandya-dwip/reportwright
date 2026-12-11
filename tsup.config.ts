import { build, defineConfig, type Options } from 'tsup';

/** Browser bundle for the HTML report UI: one classic script + one stylesheet (works over file://). */
const dashboard: Options = {
  config: false,
  entry: { report: 'src/dashboard/main.ts' },
  outDir: 'dist/dashboard',
  format: ['iife'],
  outExtension: () => ({ js: '.js' }),
  platform: 'browser',
  target: 'es2020',
  tsconfig: 'src/dashboard/tsconfig.json',
  minify: true,
  sourcemap: false,
  dts: false,
  clean: false,
  silent: true,
};

/** `reportwright` command (package `bin`): ESM only, self-contained, no Playwright import. */
const cli: Options = {
  config: false,
  entry: { cli: 'src/cli/index.ts' },
  outDir: 'dist',
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  dts: false,
  clean: false,
  silent: true,
};

export default defineConfig({
  // Each entry is a public export path; shared code goes into chunks (one copy of each class).
  entry: { index: 'src/index.ts', playwright: 'src/playwright.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  splitting: true,
  shims: true,
  outDir: 'dist',
  target: 'node22',
  external: ['@playwright/test'],
  // Built after the library so `clean` cannot remove them.
  onSuccess: async () => {
    await build(dashboard);
    await build(cli);
  },
});
