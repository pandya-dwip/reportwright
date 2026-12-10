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

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  splitting: false,
  shims: true,
  outDir: 'dist',
  target: 'node20',
  external: ['@playwright/test'],
  // Built after the library so `clean` cannot remove it.
  onSuccess: async () => {
    await build(dashboard);
  },
});
