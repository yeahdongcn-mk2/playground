#!/usr/bin/env node
/**
 * Product-tree provenance for the #814 Before / After evidence.
 *
 * The fixed capture container mounts this worktree at `/work`, but a linked
 * worktree's `.git` file points at the common gitdir outside that mount, so
 * `git rev-parse HEAD` is not usable while the screenshots are taken. Passing
 * `--after-commit` alone would therefore only be a label: a different checkout,
 * or uncommitted product edits, could be built and still be recorded as that
 * commit.
 *
 * The hashing, diffing and commit-label checks live in
 * `scripts/lib/product-tree-provenance.mjs` (Issue #972); this module only
 * pins #814's Before / After product commits and their aggregate digests.
 * `capture.mjs` refuses to build a tree whose digest differs from the pinned
 * value, and it also requires `--after-commit` to be the pinned product
 * commit, so the recorded commit label cannot drift from the built product
 * sources. Test files are excluded because Vite never bundles them and the
 * evidence commits themselves edit `src/games/snake/snake-view.test.ts`.
 *
 * The shared implementation also rejects a root-level `.env*` symlink instead
 * of silently skipping it, matching the directory walker: a symlinked build
 * input could make the fingerprint hash one checkout while Vite reads another.
 *
 * Usage:
 *
 *   node evidence/plan-814/provenance.mjs [root]
 *
 * prints `{ "root": ..., "productTreeSha256": ..., "fileCount": ... }`.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  PRODUCT_TREE_ROOTS,
  assertProductTree as assertSharedProductTree,
  assertRecordedCommit,
  computeProductTreeDigest,
} from '../../scripts/lib/product-tree-provenance.mjs';

export { PRODUCT_TREE_ROOTS, computeProductTreeDigest };

/** Task-start main `6b4bbe3e`, the defect version used by the Before lane. */
export const BASELINE_PRODUCT_COMMIT =
  '6b4bbe3e91d3a8bf935922653b0a5ff729a7126c';

/**
 * Main-reachable commit `7d930b42`, the baseline the After lane starts from.
 * The README's in-repo `after-product.patch` restores the exact historical
 * product tree shared by PR branch commits `ca38c3aa` / `1f322e50`; those
 * commits remain only as historical provenance notes in the README and docs
 * index and are not reproduction pins.
 */
export const AFTER_PRODUCT_COMMIT =
  '7d930b422a1cf1e25f3d06f3b31b5a3c3e59102f';

/**
 * Product-tree digests for the two lanes.
 *
 * Computed with `node evidence/plan-814/provenance.mjs <root>` from
 * `git archive 6b4bbe3e` and `git archive 7d930b42` plus the recorded patch
 * respectively. Re-capturing against another product tree means updating the
 * commit label and its digest together.
 */
export const BASELINE_PRODUCT_TREE_SHA256 =
  '5f7078316e16dfcfd626e5d1001c1a3a7048100994e9305e1c8a2f57df7cc079';

export const AFTER_PRODUCT_TREE_SHA256 =
  'db68e73565f6e8dbf51c854796c1d013bffcf26aedea885088d20b7151cef8fa';

/** Fail unless `root` is exactly the product tree the pinned digest records. */
export function assertProductTree(root, expected, label) {
  return assertSharedProductTree(root, expected, {
    label: `the pinned evidence tree for the ${label} lane`,
    recovery:
      'Archive / check out the recorded commit, or re-capture and update the ' +
      'pinned digest in evidence/plan-814/provenance.mjs.',
  });
}

/**
 * Validate the `--after-commit` flag against the pinned product commit.
 *
 * The tree digest proves which sources were built; this equality check proves
 * the label written into the report names that same product commit, so a valid
 * looking 40-hex sha cannot be recorded against a different tree.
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
    const root = resolve(process.argv[2] ?? process.cwd());
    const { sha256, files } = computeProductTreeDigest(root);
    console.log(
      JSON.stringify({
        root,
        productTreeSha256: sha256,
        fileCount: Object.keys(files).length,
      }),
    );
  } catch (error) {
    console.error(
      `evidence/plan-814/provenance.mjs: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    process.exitCode = 1;
  }
}
