# Releasing ReportWright

This is the checklist for publishing a version to npm. Publishing is irreversible: npm never allows a version number to be reused, even after `npm unpublish`.

## 1. Before the release

1. CI is green on `master` for every job in `.github/workflows/ci.yml` (Node 22 and 24 on Ubuntu and Windows, Node 26 on Ubuntu, and `playwright-minimum` with `@playwright/test` 1.40.0). Use Node.js 22 or later locally; `engines` is `>=22`.
2. `npm audit --omit=dev` reports no vulnerabilities. Review `npm audit` (development dependencies) and record any accepted risk in the release notes.
3. `CHANGELOG.md`: move the entries from `[Unreleased]` under the new version, set the date, leave an empty `[Unreleased]` section above it, and update the link references at the end of the file.
4. Update the version without creating a tag yet:

   ```bash
   npm version 1.0.0 --no-git-tag-version
   ```

   Then set `REPORTWRIGHT_VERSION` in `src/core/version.ts` to the same version. It is stamped into every report, and a unit test fails while the two differ.

5. Run the full verification locally:

   ```bash
   npm ci
   npm run lint && npm run format:check && npm run typecheck
   npm run build && npm test
   npm run check:package
   npm pack --dry-run   # review the file list and size
   ```

   The tarball must contain only `dist/` (including `index.*`, `playwright.*`, the shared `chunk-*`/`types-*` files, `cli.js` and `dashboard/`), `README.md`, `CHANGELOG.md`, `LICENSE` and `package.json`.

6. Commit the version bump and changelog (`chore(release): v1.0.0`) and merge it to `master`.

## 2. Publish

1. Log in with an account that has publish rights, with two-factor authentication enabled:

   ```bash
   npm login
   npm whoami
   ```

2. Publish from a clean checkout of the release commit. `prepack` rebuilds `dist/` from scratch:

   ```bash
   npm publish --dry-run
   npm publish --access public
   ```

   When publishing from GitHub Actions instead, use `npm publish --provenance --access public` with an `NPM_TOKEN` secret and `id-token: write` permission.

3. Tag the commit and push the tag:

   ```bash
   git tag -a v1.0.0 -m "v1.0.0"
   git push origin v1.0.0
   ```

4. Create the GitHub release from the tag, using `docs/releases/v1.0.0.md` as the text.

## 3. After the release

1. Check the published package in a new directory:

   ```bash
   npm install --save-dev reportwright@1.0.0
   node -e "import('reportwright').then((m) => console.log(Object.keys(m).length, 'exports'))"
   node -e "import('reportwright/playwright').then((m) => console.log(typeof m.default))"
   npx reportwright --version
   ```

## Mistakes

- **Broken release:** publish a fixed patch version. Use `npm deprecate reportwright@<version> "<reason>"` to warn users off the broken one. `npm unpublish` is only possible within 72 hours and blocks the version number permanently.
- **Wrong dist-tag:** `npm dist-tag add reportwright@<version> latest`.
