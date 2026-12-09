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
 * The hashing, diffing, manifest validation and commit-label checks live in
 * `scripts/lib/product-tree-provenance.mjs` (Issue #972); this module only
 * pins #905's product commit and the aggregate digest of
 * `after-product-tree.json`. The capture path hashes the prepared tree once and
 * calls `assertProductTreeSnapshot` to refuse to build a tree whose digest
 * differs from the pinned value; `assertProductTree` is the hashing wrapper.
 * `assertRecordedAfterCommit` requires `--after-commit` to equal the pinned
 * product commit, so the recorded commit label cannot drift from the built
 * product sources. Test files are excluded because Vite never bundles them and
 * evidence commits themselves edit `src/**` test sources.
 *
 * The manifest is `git archive 1607a6b7359be575ca92d3f74ac52138bd096bbe`
 * filtered to the shared product roots, committed as `after-product-tree.json`
 * so the check never depends on git history. Re-check the pinned tree with:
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
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  PRODUCT_TREE_ROOTS,
  assertProductTree as assertSharedProductTree,
  assertRecordedCommit,
  computeProductTreeDigest,
  createProductTreeManifest,
  diffProductTree,
  digestProductTreeFiles,
  readProductTreeManifest,
} from '../../scripts/lib/product-tree-provenance.mjs';

export {
  PRODUCT_TREE_ROOTS,
  computeProductTreeDigest,
  diffProductTree,
  digestProductTreeFiles,
};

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
 * The JSON manifest is the single source of truth. The shared reader validates
 * its commit label, per-file entries, aggregate digest and file count at load
 * time, so the module cannot silently drift from the evidence file it
 * advertises.
 */
function readPinnedProductTree() {
  return readProductTreeManifest(AFTER_PRODUCT_TREE_MANIFEST_PATH, {
    expectedCommit: AFTER_PRODUCT_COMMIT,
    expectedSha256: AFTER_PRODUCT_TREE_SHA256,
    label: 'evidence/plan-905/after-product-tree.json',
  }).files;
}

export const AFTER_PRODUCT_TREE_FILES = Object.freeze(readPinnedProductTree());

/** The pinned manifest and its aggregate digest as one value. */
export const AFTER_PRODUCT_TREE = Object.freeze({
  sha256: AFTER_PRODUCT_TREE_SHA256,
  files: AFTER_PRODUCT_TREE_FILES,
});

/** Drift and restore wording shared by the capture guard and the CLI. */
function pinnedTreeOptions(root) {
  return {
    commit: AFTER_PRODUCT_COMMIT,
    label: `the pinned #905 After product tree (${AFTER_PRODUCT_COMMIT})`,
    recovery:
      `Check out \`git archive ${AFTER_PRODUCT_COMMIT.slice(0, 8)}\` or ` +
      'update the pinned commit, manifest and digest together before ' +
      're-capturing.',
    ...(root === undefined
      ? {}
      : {
          prepareCommand:
            `git archive ${AFTER_PRODUCT_COMMIT.slice(0, 8)} | tar -x -C ` +
            root,
        }),
  };
}

/**
 * Fail unless an already computed product-tree snapshot is the pinned tree.
 *
 * Callers that also report the tree (the capture script writes its sha256 and
 * file count) hash it once and pass that same snapshot here, so the report and
 * the guard cannot describe two reads taken at different times. The snapshot is
 * re-digested from its own file map first, so a corrupted snapshot is reported
 * as such instead of blaming the pinned manifest; the comparison and drift
 * error are owned by the shared module.
 */
export function assertProductTreeSnapshot(
  root,
  actual,
  expected = AFTER_PRODUCT_TREE,
) {
  const actualDigest = digestProductTreeFiles(actual.files);
  if (actual.sha256 !== actualDigest) {
    throw new Error(
      `Product tree ${root} snapshot is inconsistent: recorded sha256 ` +
        `${actual.sha256} does not hash its file map (${actualDigest}); hash ` +
        'the tree once and pass that snapshot.',
    );
  }
  return assertSharedProductTree(root, expected, {
    ...pinnedTreeOptions(root),
    actual,
  });
}

/**
 * Fail unless `root` is exactly the pinned product tree.
 *
 * Hashes the tree once and delegates to `assertProductTreeSnapshot`, which owns
 * the comparison and error. `expected` defaults to `AFTER_PRODUCT_TREE`; tests
 * may pass a small fixture manifest.
 */
export function assertProductTree(root, expected = AFTER_PRODUCT_TREE) {
  return assertProductTreeSnapshot(
    root,
    computeProductTreeDigest(root),
    expected,
  );
}

/**
 * Validate the `--after-commit` flag against the pinned product commit.
 *
 * The tree digest proves which sources were built; this equality check proves
 * the label written into `capture-report.json` names that same product commit,
 * so a valid looking 40-hex sha cannot be recorded against a different tree.
 */
export function assertRecordedAfterCommit(value) {
  return assertRecordedCommit(value, AFTER_PRODUCT_COMMIT, {
    flag: '--after-commit',
    label: 'recorded product commit',
  });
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
    // Compute once and reuse the snapshot for both stdout and the drift check:
    // a second hash could describe a different tree and let drift exit 0.
    const actual = computeProductTreeDigest(root, pinnedTreeOptions(root));
    const payload = createProductTreeManifest(root, AFTER_PRODUCT_COMMIT, {
      actual,
    });
    console.log(
      JSON.stringify(manifest ? payload : { root, ...payload }, null, 2),
    );
    assertSharedProductTree(root, AFTER_PRODUCT_TREE, {
      ...pinnedTreeOptions(root),
      actual,
    });
  } catch (error) {
    console.error(
      `evidence/plan-905/provenance.mjs: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    process.exitCode = 1;
  }
}
