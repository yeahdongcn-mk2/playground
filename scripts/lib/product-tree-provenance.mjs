#!/usr/bin/env node
/**
 * Shared product-tree provenance for screenshot evidence (Issue #972).
 *
 * The fixed capture container mounts a worktree at `/work`, but a linked
 * worktree's `.git` file points at the common gitdir outside that mount, so
 * `git rev-parse HEAD` is not usable while screenshots are taken. Passing a
 * commit flag alone would therefore only be a label: a different checkout, or
 * uncommitted product edits, could be built and still be recorded as that
 * commit.
 *
 * This module pins one sha256 over the files that decide the built site (see
 * `PRODUCT_TREE_ROOTS` plus any root-level `.env*` file Vite would read) and
 * the per-file sha256 manifest those bytes hash to. `#905` and `#814` evidence
 * both reuse this implementation and keep only their own fixed commit / digest
 * constants, so the two capture paths cannot drift apart again.
 *
 * The controlled `BUILD_SCRIPT_ROOTS` entries cover only the `scripts/` files
 * the production build actually reads or executes: `vite.config.ts` imports
 * `scripts/lib/pages-deploy.mjs`; the build also runs
 * `scripts/generate-playbook.ts`, which reads `scripts/playbook/` (`render.ts`,
 * `content/*` and `types.ts`), and `scripts/generate-pwa.mjs`, which reads
 * `scripts/lib/pwa-build.mjs` and `scripts/pwa/` (`sw-template.js`). Capture,
 * CI and developer tooling scripts elsewhere under `scripts/` are deliberately
 * excluded so unrelated tooling edits do not invalidate evidence digests. A
 * build-script root that is absent from a historical fixed archive (for
 * example a commit that predates the PWA or playbook files) is skipped; any
 * file that exists is hashed, so adding, editing or removing a build script
 * changes the manifest and digest.
 *
 * The manifest format is:
 *
 *   { "commit": "<40-char sha>", "productTreeSha256": "<64-char sha>",
 *     "fileCount": <number>, "files": { "<posix path>": "<64-char sha>" } }
 *
 * `readProductTreeManifest` validates that the commit label, per-file entries,
 * aggregate digest and file count stay consistent, so a committed manifest
 * cannot silently describe another tree. The CLI generates and re-checks such
 * a manifest without needing git inside the capture container:
 *
 *   node scripts/lib/product-tree-provenance.mjs <root> --commit <sha>
 *   node scripts/lib/product-tree-provenance.mjs <root> --commit <sha> \
 *     --check evidence/<plan>/after-product-tree.json
 *
 * The first form prints the actual manifest (with `root`); `--manifest` drops
 * `root` so it can be committed as-is. `--check` reads a committed manifest,
 * validates it, and fails with every added / removed / modified path when the
 * checkout has drifted from it.
 */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Controlled `scripts/` build inputs: only files the production build reads
 * or executes. Screenshot, CI and general tooling scripts are intentionally not
 * product-tree roots.
 */
export const BUILD_SCRIPT_ROOTS = Object.freeze([
  'scripts/lib/pages-deploy.mjs',
  'scripts/generate-pwa.mjs',
  'scripts/lib/pwa-build.mjs',
  'scripts/pwa',
  'scripts/generate-playbook.ts',
  'scripts/playbook',
]);

/** Build inputs whose bytes decide the preview the screenshots capture. */
export const PRODUCT_TREE_ROOTS = Object.freeze([
  'index.html',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'public',
  'src',
  ...BUILD_SCRIPT_ROOTS,
]);

/** Roots that historical pinned archives may predate; hash them when present. */
const OPTIONAL_PRODUCT_TREE_ROOTS = new Set(BUILD_SCRIPT_ROOTS);

/** A per-file product sha256 as lower-case hex, exactly 64 characters. */
export const PRODUCT_TREE_SHA256_PATTERN = /^[0-9a-f]{64}$/;

/** A product commit as the repository records it: 40 lower-case hex chars. */
export const PRODUCT_TREE_COMMIT_PATTERN = /^[0-9a-f]{40}$/;

/** Unit / e2e test sources are not bundled by `vite build`. */
const EXCLUDED_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** OS / editor droppings that never enter the Vite build. */
const IGNORED_FILE_NAMES = new Set(['.DS_Store', 'Thumbs.db']);

/** Vite reads `.env`, `.env.local`, `.env.<mode>` … from the project root. */
const ENV_FILE = /^\.env(?:\.|$)/;

/** Default label used when a caller does not describe the expected tree. */
const DEFAULT_LABEL = 'the pinned product tree';

function missingProductTreeError(root, relativePath, prepareCommand) {
  const hint =
    prepareCommand === null || prepareCommand === undefined
      ? ' Prepare the recorded commit before capturing.'
      : ` Prepare the recorded commit first:\n  ${prepareCommand}`;
  return new Error(
    `Product tree ${root} is missing "${relativePath}".${hint}`,
  );
}

/**
 * Resolve a concrete prepare command for a missing tree.
 *
 * A caller that names the pinned commit gets a runnable archive command; a
 * caller with no commit pin only gets the generic prepare instruction.
 */
function resolvePrepareCommand(root, options) {
  if (typeof options.prepareCommand === 'string') {
    return options.prepareCommand;
  }
  if (typeof options.commit === 'string') {
    return `git archive ${options.commit.slice(0, 8)} | tar -x -C ${root}`;
  }
  return null;
}

function collect(root, relativePath, files, prepareCommand, optional = false) {
  const absolute = join(root, relativePath);
  let stats;
  try {
    stats = lstatSync(absolute);
  } catch (error) {
    if (optional && error && error.code === 'ENOENT') {
      return;
    }
    throw missingProductTreeError(root, relativePath, prepareCommand);
  }
  if (stats.isSymbolicLink()) {
    throw new Error(
      `Product tree ${root} contains a symlink at "${relativePath}"; refusing ` +
        'to fingerprint it because one checkout could resolve elsewhere.',
    );
  }
  if (stats.isDirectory()) {
    for (const name of readdirSync(absolute).sort()) {
      if (IGNORED_FILE_NAMES.has(name)) {
        continue;
      }
      collect(root, `${relativePath}/${name}`, files, prepareCommand);
    }
    return;
  }
  const posix = relativePath.split(sep).join('/');
  if (EXCLUDED_FILE.test(posix)) {
    return;
  }
  files.push(posix);
}

/** Root-level `.env*` files Vite loads into the build, if any exist. */
function rootEnvFiles(root, prepareCommand) {
  let names;
  try {
    names = readdirSync(root);
  } catch {
    throw missingProductTreeError(root, '.env*', prepareCommand);
  }
  return names
    .filter((name) => ENV_FILE.test(name))
    .sort()
    .filter((name) => {
      const stats = lstatSync(join(root, name));
      // `.env*` is a build input Vite follows, so a symlink here would let the
      // fingerprint hash one checkout while the build reads another. Mirror
      // `collect`: refuse to fingerprint symlinks instead of skipping them.
      if (stats.isSymbolicLink()) {
        throw new Error(
          `Product tree ${root} contains a symlink at "${name}"; refusing ` +
            'to fingerprint it because one checkout could resolve elsewhere.',
        );
      }
      return stats.isFile();
    });
}

/**
 * Deterministic aggregate sha256 over one `path -> per-file sha256` map.
 *
 * Paths are sorted and hashed as `file\0<posix path>\0<sha256 bytes>` so a
 * rename or an edit both change the aggregate. Invalid per-file hashes are
 * rejected instead of being silently truncated by `Buffer.from`.
 */
export function digestProductTreeFiles(files) {
  const digest = createHash('sha256');
  for (const file of Object.keys(files).sort()) {
    const fileSha256 = files[file];
    if (
      typeof fileSha256 !== 'string' ||
      !PRODUCT_TREE_SHA256_PATTERN.test(fileSha256)
    ) {
      throw new Error(
        `Product tree manifest has an invalid sha256 for "${file}": ` +
          `${JSON.stringify(fileSha256)}`,
      );
    }
    digest.update(`file\0${file}\0`);
    digest.update(Buffer.from(fileSha256, 'hex'));
  }
  return digest.digest('hex');
}

/**
 * Deterministic digest of one checkout's product files.
 *
 * Returns the aggregate `sha256` and the `files` map it was computed from so
 * callers can diff the actual tree against a pinned manifest. Never reads
 * `node_modules`, `dist`, `evidence`, `tests` or non-build `scripts/` tooling.
 * Controlled build-script roots are skipped only when absent from a historical
 * archive; present files (and removals of previously recorded files) still
 * change the manifest and digest.
 */
export function computeProductTreeDigest(root, options = {}) {
  const prepareCommand = resolvePrepareCommand(root, options);
  const names = [];
  for (const top of PRODUCT_TREE_ROOTS) {
    collect(
      root,
      top,
      names,
      prepareCommand,
      OPTIONAL_PRODUCT_TREE_ROOTS.has(top),
    );
  }
  for (const envFile of rootEnvFiles(root, prepareCommand)) {
    names.push(envFile);
  }
  names.sort();
  const files = {};
  for (const file of names) {
    files[file] = createHash('sha256')
      .update(readFileSync(join(root, file)))
      .digest('hex');
  }
  return { sha256: digestProductTreeFiles(files), files };
}

/**
 * Categorise the difference between a pinned and an actual file manifest.
 *
 * `added` files exist only in `actual`, `removed` files only in `expected`,
 * and `modified` files exist in both with different per-file sha256. Every
 * list is sorted so error messages are reproducible.
 */
export function diffProductTree(expected, actual) {
  const added = [];
  const removed = [];
  const modified = [];
  for (const file of Object.keys(actual).sort()) {
    if (!Object.hasOwn(expected, file)) {
      added.push(file);
    } else if (expected[file] !== actual[file]) {
      modified.push(file);
    }
  }
  for (const file of Object.keys(expected).sort()) {
    if (!Object.hasOwn(actual, file)) {
      removed.push(file);
    }
  }
  return { added, removed, modified };
}

function describeProductTreeDrift(drift) {
  const lines = [];
  for (const [kind, files] of [
    ['added', drift.added],
    ['removed', drift.removed],
    ['modified', drift.modified],
  ]) {
    for (const file of files) {
      lines.push(`  ${kind}: ${file}`);
    }
  }
  return lines.join('\n');
}

function defaultRecovery(commit) {
  if (typeof commit === 'string') {
    return (
      `Check out \`git archive ${commit.slice(0, 8)}\` or update the pinned ` +
      'commit and digest together before re-capturing.'
    );
  }
  return (
    'Check out the recorded commit or update the pinned digest together ' +
    'before re-capturing.'
  );
}

/**
 * Build the error for a checkout whose product tree does not match its pin.
 *
 * `expected` may be a digest-only pin or a full `{ sha256, files }` manifest;
 * only the latter can list per-file drift. An expected manifest whose own
 * digest contradicts its file map is reported separately so a broken pin is
 * not mistaken for a drifted checkout.
 */
function productTreeDriftError(root, expected, actual, drift, options) {
  const expectedCount =
    expected.files === null || expected.files === undefined
      ? null
      : Object.keys(expected.files).length;
  const actualFileCount = Object.keys(actual.files).length;
  const drifted =
    drift !== null &&
    drift.added.length + drift.removed.length + drift.modified.length > 0;
  const expectedSummary =
    expectedCount === null
      ? expected.sha256
      : `${expected.sha256} (${expectedCount} product files)`;
  const actualSummary = `${actual.sha256} (${actualFileCount} product files)`;
  const details =
    drift === null
      ? null
      : drifted
        ? `drifted files:\n${describeProductTreeDrift(drift)}`
        : 'the expected manifest digest is inconsistent with its file map.';
  const recovery =
    typeof options.recovery === 'string'
      ? options.recovery
      : defaultRecovery(options.commit);
  return new Error(
    `Product tree ${root} does not match ${options.label ?? DEFAULT_LABEL}:\n` +
      `  expected sha256: ${expectedSummary}\n` +
      `  actual sha256:   ${actualSummary}\n` +
      (details === null ? '' : `${details}\n`) +
      recovery,
  );
}

/**
 * Fail before building unless `root` is exactly the pinned product tree.
 *
 * `expected` is either a full `{ sha256, files }` manifest (which lets the
 * error list every added / removed / modified path) or a bare digest string
 * for callers that only pin the aggregate value. `options.actual` reuses a
 * digest the caller already computed, so a CLI can print the same snapshot it
 * verifies instead of hashing the tree twice. The error names the pinned tree
 * and how to restore it, so callers fix the checkout instead of re-labelling a
 * drifted build.
 */
export function assertProductTree(root, expected, options = {}) {
  const expectedTree =
    typeof expected === 'string' ? { sha256: expected, files: null } : expected;
  const actual = options.actual ?? computeProductTreeDigest(root, options);
  const drift =
    expectedTree.files === null || expectedTree.files === undefined
      ? null
      : diffProductTree(expectedTree.files, actual.files);
  const digestMatches = actual.sha256 === expectedTree.sha256;
  const drifted =
    drift !== null &&
    drift.added.length + drift.removed.length + drift.modified.length > 0;
  if (digestMatches && !drifted) {
    return actual.sha256;
  }
  throw productTreeDriftError(root, expectedTree, actual, drift, options);
}

/**
 * The canonical commit-label mismatch error for one manifest.
 *
 * Shared with `ensureProductTreeManifest` so a mismatch keeps one message
 * whether the caller re-reads through `readProductTreeManifest` or throws
 * directly.
 */
function productTreeManifestCommitMismatch(label, recorded, expected) {
  return new Error(
    `Product tree manifest ${label} records commit ` +
      `${JSON.stringify(recorded)}, expected ${expected}; ` +
      'update the commit, digest and manifest together.',
  );
}

/**
 * Validate one product-tree manifest and its self-consistency.
 *
 * Checks, in order: the commit label (format and optional pin), every POSIX
 * per-file path and sha256, the aggregate digest against the file map and an
 * optional pin, and finally the recorded file count. Any mismatch fails loudly
 * so a stale or hand-edited manifest cannot vouch for a different tree.
 */
export function readProductTreeManifest(path, options = {}) {
  const label =
    typeof options.label === 'string' ? options.label : String(path);
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot read product tree manifest ${label}: ${detail}`);
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Product tree manifest ${label} must be a JSON object.`);
  }
  if (
    typeof raw.commit !== 'string' ||
    !PRODUCT_TREE_COMMIT_PATTERN.test(raw.commit)
  ) {
    throw new Error(
      `Product tree manifest ${label} has an invalid commit ` +
        `${JSON.stringify(raw.commit)}; expected a full 40-character ` +
        'lower-case sha.',
    );
  }
  if (
    typeof options.expectedCommit === 'string' &&
    raw.commit !== options.expectedCommit
  ) {
    throw productTreeManifestCommitMismatch(
      label,
      raw.commit,
      options.expectedCommit,
    );
  }
  if (
    raw.files === null ||
    typeof raw.files !== 'object' ||
    Array.isArray(raw.files)
  ) {
    throw new Error(
      `Product tree manifest ${label} must map product file paths to sha256 ` +
        'values.',
    );
  }
  const files = {};
  for (const [file, fileSha256] of Object.entries(raw.files)) {
    if (file === '' || file.startsWith('/') || file.includes('\\')) {
      throw new Error(
        `Product tree manifest ${label} has an invalid POSIX path ` +
          `${JSON.stringify(file)}.`,
      );
    }
    if (
      typeof fileSha256 !== 'string' ||
      !PRODUCT_TREE_SHA256_PATTERN.test(fileSha256)
    ) {
      throw new Error(
        `Product tree manifest ${label} has an invalid sha256 for "${file}": ` +
          `${JSON.stringify(fileSha256)}.`,
      );
    }
    files[file] = fileSha256;
  }
  if (
    typeof raw.productTreeSha256 !== 'string' ||
    !PRODUCT_TREE_SHA256_PATTERN.test(raw.productTreeSha256)
  ) {
    throw new Error(
      `Product tree manifest ${label} has an invalid aggregate digest ` +
        `${JSON.stringify(raw.productTreeSha256)}; expected 64 lower-case ` +
        'hex characters.',
    );
  }
  if (
    typeof options.expectedSha256 === 'string' &&
    raw.productTreeSha256 !== options.expectedSha256
  ) {
    throw new Error(
      `Product tree manifest ${label} records digest ` +
        `${JSON.stringify(raw.productTreeSha256)}, expected ` +
        `${options.expectedSha256}.`,
    );
  }
  const computedSha256 = digestProductTreeFiles(files);
  if (computedSha256 !== raw.productTreeSha256) {
    throw new Error(
      `Product tree manifest ${label} entries hash to ${computedSha256}, ` +
        `expected ${raw.productTreeSha256}; update the manifest and digest ` +
        'together.',
    );
  }
  if (raw.fileCount !== Object.keys(files).length) {
    throw new Error(
      `Product tree manifest ${label} records ` +
        `${JSON.stringify(raw.fileCount)} files but lists ` +
        `${Object.keys(files).length}.`,
    );
  }
  return {
    commit: raw.commit,
    productTreeSha256: raw.productTreeSha256,
    fileCount: raw.fileCount,
    files,
  };
}

/**
 * Build the canonical manifest for one checkout and commit label.
 *
 * `options.actual` reuses an already-computed digest. The returned object has
 * exactly the shape `readProductTreeManifest` validates, so the CLI output can
 * be committed and read back without transformation.
 */
export function createProductTreeManifest(root, commit, options = {}) {
  if (
    typeof commit !== 'string' ||
    !PRODUCT_TREE_COMMIT_PATTERN.test(commit)
  ) {
    throw new Error(
      `Product tree commit must be a full 40-character lower-case sha, got ` +
        `${JSON.stringify(commit)}.`,
    );
  }
  const actual = options.actual ?? computeProductTreeDigest(root, options);
  return {
    commit,
    productTreeSha256: actual.sha256,
    fileCount: Object.keys(actual.files).length,
    files: actual.files,
  };
}

/**
 * Return the provenance for one prepared tree, refreshing a committed
 * manifest only when the caller deliberately pinned a different commit.
 *
 * Without a committed manifest the tree is fingerprinted under `commit`. With
 * one, the manifest is validated (commit label, self-consistency, then the
 * prepared tree), so a drifted checkout fails with every added / removed /
 * modified path instead of being relabelled.
 *
 * `refreshOnCommitChange` covers a capture script's explicit
 * `--after-commit <new head>` path: when the requested commit differs from the
 * manifest's recorded label, the manifest is regenerated from the prepared
 * tree under the new commit instead of failing the old label. The caller must
 * have prepared that tree for the new commit (the capture container cannot run
 * git, so the host extracts the archive first); the returned manifest records
 * the tree that was actually hashed.
 */
export function ensureProductTreeManifest(root, manifestPath, options = {}) {
  const { commit, refreshOnCommitChange = false } = options;
  if (!existsSync(manifestPath)) {
    return createProductTreeManifest(root, commit, options);
  }
  const committed = readProductTreeManifest(manifestPath);
  if (committed.commit !== commit) {
    if (refreshOnCommitChange) {
      return createProductTreeManifest(root, commit, options);
    }
    throw productTreeManifestCommitMismatch(
      manifestPath,
      committed.commit,
      commit,
    );
  }
  assertProductTree(
    root,
    { sha256: committed.productTreeSha256, files: committed.files },
    { ...options, commit },
  );
  return committed;
}

/**
 * Validate a recorded commit label against the pinned product commit.
 *
 * The tree digest proves which sources were built; this equality check proves
 * the label written into an evidence report names that same product commit, so
 * a valid looking 40-hex sha cannot be recorded against a different tree.
 */
export function assertRecordedCommit(value, expectedCommit, options = {}) {
  const flag = options.flag ?? '--commit';
  if (value === null || value === undefined) {
    throw new Error(
      `Pass ${flag} <40-char product commit>; the pinned product-tree ` +
        'manifest checks that this checkout matches it.',
    );
  }
  if (
    typeof value !== 'string' ||
    !PRODUCT_TREE_COMMIT_PATTERN.test(value)
  ) {
    throw new Error(
      `${flag} must be a full 40-character lowercase sha, got ` +
        `${JSON.stringify(value)}`,
    );
  }
  if (value !== expectedCommit) {
    throw new Error(
      `${flag} ${value} does not match the ${options.label ?? 'recorded product commit'} ` +
        `${expectedCommit}; update the pinned commit and digest together ` +
        'before re-capturing.',
    );
  }
  return value;
}

/** Parse `--flag value` / `--flag=value` and one positional root. */
function parseCliArgs(argv) {
  let commit = null;
  let checkPath = null;
  let manifestOnly = false;
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--manifest') {
      manifestOnly = true;
    } else if (argument === '--check') {
      const value = argv[index + 1];
      if (value === undefined || value === '') {
        throw new Error('--check needs a manifest path.');
      }
      checkPath = value;
      index += 1;
    } else if (argument.startsWith('--check=')) {
      checkPath = argument.slice('--check='.length);
    } else if (argument === '--commit') {
      const value = argv[index + 1];
      if (value === undefined || value === '') {
        throw new Error('--commit needs a full 40-character product commit.');
      }
      commit = value;
      index += 1;
    } else if (argument.startsWith('--commit=')) {
      commit = argument.slice('--commit='.length);
    } else if (argument.startsWith('--')) {
      throw new Error(`Unknown option ${argument}.`);
    } else {
      positional.push(argument);
    }
  }
  if (positional.length > 1) {
    throw new Error(
      `Expected one root path, got ${positional.length}: ${positional.join(', ')}.`,
    );
  }
  return {
    root: resolve(positional[0] ?? process.cwd()),
    commit,
    checkPath,
    manifestOnly,
  };
}

/**
 * Run the shared manifest CLI and return its exit code.
 *
 * Always prints the actual manifest first so a drifted checkout can be diffed
 * field by field; `--manifest` drops the absolute `root` so the output can be
 * committed, and `--check <path>` then verifies the committed manifest before
 * exiting non-zero on drift. The CLI never shells out to git.
 */
export function runProductTreeProvenanceCli(argv, options = {}) {
  const name = options.name ?? 'scripts/lib/product-tree-provenance.mjs';
  try {
    const parsed = parseCliArgs(argv);
    if (parsed.commit === null) {
      throw new Error(
        'Pass --commit <40-char product commit> to label the generated manifest.',
      );
    }
    const actual = computeProductTreeDigest(parsed.root, {
      commit: parsed.commit,
    });
    const payload = createProductTreeManifest(parsed.root, parsed.commit, {
      actual,
    });
    console.log(
      JSON.stringify(
        parsed.manifestOnly ? payload : { root: parsed.root, ...payload },
        null,
        2,
      ),
    );
    if (parsed.checkPath !== null) {
      const expected = readProductTreeManifest(parsed.checkPath, {
        expectedCommit: parsed.commit,
        label: parsed.checkPath,
      });
      assertProductTree(
        parsed.root,
        { sha256: expected.productTreeSha256, files: expected.files },
        {
          actual,
          label: parsed.checkPath,
          commit: parsed.commit,
          recovery:
            `Check out \`git archive ${parsed.commit.slice(0, 8)}\` or update ` +
            `${parsed.checkPath} and the pinned commit together.`,
        },
      );
    }
    return 0;
  } catch (error) {
    console.error(
      `${name}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  process.exitCode = runProductTreeProvenanceCli(process.argv.slice(2));
}
