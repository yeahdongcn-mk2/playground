#!/usr/bin/env node
/**
 * Product-tree provenance for the #905 Before / After evidence.
 *
 * The fixed capture container mounts this worktree at `/work`, but a linked
 * worktree's `.git` file points at the common gitdir outside that mount, so
 * `git rev-parse HEAD` is not usable while the screenshots are taken. Passing
 * `--after-commit` alone would therefore only be a label: a different checkout,
 * or uncommitted product edits, could be built and still be recorded as that
 * commit.
 *
 * This module pins one sha256 over the files that decide the built `#/records`
 * page (see `PRODUCT_TREE_ROOTS` plus any `.env*` file Vite would read) and the
 * per-file sha256 manifest those bytes hash to. A capture path can call
 * `assertProductTree` to refuse to build a tree whose digest differs from the
 * pinned value, and `assertRecordedAfterCommit` to require `--after-commit` to
 * equal the pinned product commit, so the recorded commit label cannot drift
 * from the built product sources. Test files are excluded because Vite never
 * bundles them and evidence commits themselves edit `src/**` test sources.
 *
 * The manifest is `git archive 1607a6b7359be575ca92d3f74ac52138bd096bbe`
 * filtered to the same roots as `evidence/plan-814/provenance.mjs`, committed
 * as `after-product-tree.json` so the check never depends on git history.
 * Re-check the pinned tree with:
 *
 *   node evidence/plan-905/provenance.mjs <archive-root>
 *
 * prints `{ "root": ..., "productTreeSha256": ..., "fileCount": ..., "files" }`
 * and exits non-zero when the tree drifts from the pinned manifest. Add
 * `--manifest` to print exactly `after-product-tree.json` (no `root` field), so
 * an expanded `git archive 1607a6b7` can reproduce the committed manifest.
 * Stdout is only the pinned manifest when the exit code is 0; on drift it still
 * prints the actual tree so callers can diff it, but must not treat it as the
 * committed manifest.
 */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Build inputs whose bytes decide the preview the screenshots capture. */
export const PRODUCT_TREE_ROOTS = Object.freeze([
  'index.html',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'public',
  'src',
]);

/** Unit / e2e test sources are not bundled by `vite build`. */
const EXCLUDED_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** OS / editor droppings that never enter the Vite build. */
const IGNORED_FILE_NAMES = new Set(['.DS_Store', 'Thumbs.db']);

/** Vite reads `.env`, `.env.local`, `.env.<mode>` … from the project root. */
const ENV_FILE = /^\.env(?:\.|$)/;

/** Product commit the After screenshots serve (`git archive 1607a6b7`). */
export const AFTER_PRODUCT_COMMIT =
  '1607a6b7359be575ca92d3f74ac52138bd096bbe';

/**
 * Aggregate sha256 over `AFTER_PRODUCT_TREE_FILES`: paths sorted, each file
 * contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const AFTER_PRODUCT_TREE_SHA256 =
  'd1579a4fb64cd9a5a0ca5e5dd62c626118bebb514c2c1c533d564350e4fd1d7d';

/** Committed per-file manifest, usable inside the capture container without git. */
export const AFTER_PRODUCT_TREE_MANIFEST_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  'after-product-tree.json',
);

/**
 * Per-file sha256 of the pinned product tree, keyed by POSIX path.
 *
 * The JSON manifest is the single source of truth. Validation at load time
 * keeps its commit label, per-file entries and aggregate digest in lockstep,
 * so the module cannot silently drift from the evidence file it advertises.
 */
function readPinnedProductTree() {
  const raw = JSON.parse(readFileSync(AFTER_PRODUCT_TREE_MANIFEST_PATH, 'utf8'));
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(
      'evidence/plan-905/after-product-tree.json must be a JSON object.',
    );
  }
  if (raw.commit !== AFTER_PRODUCT_COMMIT) {
    throw new Error(
      `after-product-tree.json records commit ${JSON.stringify(raw.commit)}, ` +
        `expected ${AFTER_PRODUCT_COMMIT}; update the commit, digest and ` +
        'manifest together.',
    );
  }
  if (
    raw.files === null ||
    typeof raw.files !== 'object' ||
    Array.isArray(raw.files)
  ) {
    throw new Error(
      'after-product-tree.json must map product file paths to sha256 values.',
    );
  }
  const files = {};
  for (const [file, fileSha256] of Object.entries(raw.files)) {
    if (file === '' || file.startsWith('/') || file.includes('\\')) {
      throw new Error(
        `after-product-tree.json has an invalid POSIX path ${JSON.stringify(file)}.`,
      );
    }
    if (typeof fileSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(fileSha256)) {
      throw new Error(
        `after-product-tree.json has an invalid sha256 for "${file}": ` +
          `${JSON.stringify(fileSha256)}.`,
      );
    }
    files[file] = fileSha256;
  }
  const sha256 = digestProductTreeFiles(files);
  if (raw.productTreeSha256 !== AFTER_PRODUCT_TREE_SHA256) {
    throw new Error(
      `after-product-tree.json records digest ` +
        `${JSON.stringify(raw.productTreeSha256)}, expected ` +
        `${AFTER_PRODUCT_TREE_SHA256}.`,
    );
  }
  if (sha256 !== AFTER_PRODUCT_TREE_SHA256) {
    throw new Error(
      `after-product-tree.json entries hash to ${sha256}, expected ` +
        `${AFTER_PRODUCT_TREE_SHA256}; update the manifest and digest together.`,
    );
  }
  if (raw.fileCount !== Object.keys(files).length) {
    throw new Error(
      `after-product-tree.json records ${JSON.stringify(raw.fileCount)} files ` +
        `but lists ${Object.keys(files).length}.`,
    );
  }
  return files;
}

export const AFTER_PRODUCT_TREE_FILES = Object.freeze(readPinnedProductTree());

/** The pinned manifest and its aggregate digest as one value. */
export const AFTER_PRODUCT_TREE = Object.freeze({
  sha256: AFTER_PRODUCT_TREE_SHA256,
  files: AFTER_PRODUCT_TREE_FILES,
});

function collect(root, relativePath, files) {
  const absolute = join(root, relativePath);
  let stats;
  try {
    stats = lstatSync(absolute);
  } catch {
    throw new Error(
      `Product tree ${root} is missing "${relativePath}"; prepare the recorded ` +
        'commit before capturing.',
    );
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
      collect(root, `${relativePath}/${name}`, files);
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
function rootEnvFiles(root) {
  return readdirSync(root)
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
    if (typeof fileSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(fileSha256)) {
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
 * callers can diff the actual tree against the pinned manifest. Never reads
 * `node_modules`, `dist`, `evidence` or `tests`.
 */
export function computeProductTreeDigest(root) {
  const names = [];
  for (const top of PRODUCT_TREE_ROOTS) {
    collect(root, top, names);
  }
  for (const envFile of rootEnvFiles(root)) {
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

/**
 * Fail before building unless `root` is exactly the pinned product tree.
 *
 * `expected` defaults to `AFTER_PRODUCT_TREE`; tests may pass a small fixture
 * manifest, but the capture path always relies on the default pin. The error
 * lists every added / removed / modified path and how to restore the recorded
 * tree, so callers can fix the checkout instead of re-labelling a drifted
 * build.
 */
function productTreeDriftError(root, expected, actual, drift) {
  const expectedFileCount = Object.keys(expected.files).length;
  const actualFileCount = Object.keys(actual.files).length;
  const drifted =
    drift.added.length + drift.removed.length + drift.modified.length > 0;
  const expectedSummary =
    `${expected.sha256} (${expectedFileCount} product files)`;
  const actualSummary = `${actual.sha256} (${actualFileCount} product files)`;
  const details = drifted
    ? `drifted files:\n${describeProductTreeDrift(drift)}`
    : 'the expected manifest digest is inconsistent with its file map.';
  return new Error(
    `Product tree ${root} does not match the pinned #905 After product tree ` +
      `(${AFTER_PRODUCT_COMMIT}):\n` +
      `  expected sha256: ${expectedSummary}\n` +
      `  actual sha256:   ${actualSummary}\n` +
      `${details}\n` +
      `Check out \`git archive ${AFTER_PRODUCT_COMMIT.slice(0, 8)}\` or update ` +
      'the pinned commit, manifest and digest together before re-capturing.',
  );
}

export function assertProductTree(root, expected = AFTER_PRODUCT_TREE) {
  const actual = computeProductTreeDigest(root);
  const drift = diffProductTree(expected.files, actual.files);
  const drifted =
    drift.added.length + drift.removed.length + drift.modified.length > 0;
  if (actual.sha256 === expected.sha256 && !drifted) {
    return actual.sha256;
  }
  throw productTreeDriftError(root, expected, actual, drift);
}

/**
 * Validate the `--after-commit` flag against the pinned product commit.
 *
 * The tree digest proves which sources were built; this equality check proves
 * the label written into `capture-report.json` names that same product commit,
 * so a valid looking 40-hex sha cannot be recorded against a different tree.
 */
export function assertRecordedAfterCommit(value) {
  if (value === null || value === undefined) {
    throw new Error(
      'Pass --after-commit <40-char product commit>; the pinned product-tree ' +
        'manifest checks that this checkout matches it.',
    );
  }
  if (!/^[0-9a-f]{40}$/.test(value)) {
    throw new Error(
      `--after-commit must be a full 40-character lowercase sha, got ` +
        `${JSON.stringify(value)}`,
    );
  }
  if (value !== AFTER_PRODUCT_COMMIT) {
    throw new Error(
      `--after-commit ${value} does not match the recorded product commit ` +
        `${AFTER_PRODUCT_COMMIT}; update the pinned commit and digest together ` +
        'before re-capturing.',
    );
  }
  return value;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  try {
    const args = process.argv.slice(2);
    const manifest = args.includes('--manifest');
    const rootArg = args.find((arg) => arg !== '--manifest');
    const root = resolve(rootArg ?? process.cwd());
    const { sha256, files } = computeProductTreeDigest(root);
    const payload = {
      commit: AFTER_PRODUCT_COMMIT,
      productTreeSha256: sha256,
      fileCount: Object.keys(files).length,
      files,
    };
    // Print the manifest even when the tree drifts, so `--manifest` can diff a
    // drifted checkout. Reuse the printed snapshot for the drift check: a
    // second hash could describe a different tree and let drift exit 0.
    console.log(
      JSON.stringify(manifest ? payload : { root, ...payload }, null, 2),
    );
    if (sha256 !== AFTER_PRODUCT_TREE_SHA256) {
      throw productTreeDriftError(
        root,
        AFTER_PRODUCT_TREE,
        { sha256, files },
        diffProductTree(AFTER_PRODUCT_TREE.files, files),
      );
    }
  } catch (error) {
    console.error(
      `evidence/plan-905/provenance.mjs: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    process.exitCode = 1;
  }
}
