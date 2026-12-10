#!/usr/bin/env node
/**
 * Product-tree provenance for the #716 t1 Before / After evidence.
 *
 * The fixed capture container mounts this worktree at `/work`, but a linked
 * worktree's `.git` file points at the common gitdir outside that mount, so
 * `git rev-parse HEAD` is not usable while the screenshots are taken. Passing
 * `--after-commit` alone would therefore only be a label: a different checkout,
 * or uncommitted product edits, could be built and still be recorded as that
 * commit.
 *
 * The hashing, diffing, manifest validation and commit-label checks live in
 * `scripts/lib/product-tree-provenance.mjs` (Issue #972); this module only pins
 * #716's Before / After product commits and the product trees those commits
 * build. `capture-records.mjs` builds `.plan/plan-716-before` and
 * `.plan/plan-716-after`, calls `assertProductTree` on each before Vite runs,
 * and requires `--after-commit` to equal the pinned After product commit, so a
 * drifted archive or a mislabelled commit cannot be captured.
 *
 * Test files are excluded because Vite never bundles them and evidence commits
 * themselves edit `src/**` test sources.
 *
 * The manifests are `git archive` outputs filtered to the shared product roots:
 *
 *   git archive c0769bf2 | tar -x -C .plan/plan-716-before
 *   git archive b87f25e6 | tar -x -C .plan/plan-716-after
 *   node scripts/lib/product-tree-provenance.mjs .plan/plan-716-before \
 *     --commit c0769bf28b7e15b60dbf1fc58c90f00e3b9ce7a5 --manifest \
 *     > evidence/plan-716-records/before-product-tree.json
 *   node scripts/lib/product-tree-provenance.mjs .plan/plan-716-after \
 *     --commit b87f25e61d65a6627910eb43d9b012ee14363184 --manifest \
 *     > evidence/plan-716-records/after-product-tree.json
 *
 * They are committed so the checks never depend on git history. Re-check one
 * pinned tree from its archive root with:
 *
 *   node evidence/plan-716-records/provenance.mjs <archive-root> --lane after
 *
 * prints `{ "root": ..., "commit": ..., "productTreeSha256": ...,
 * "fileCount": ..., "files" }` and exits non-zero when the tree drifts from
 * the pinned manifest, listing every added / removed / modified path. Add
 * `--manifest` to print exactly the committed manifest (no `root` field).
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

/** Product commit the Before screenshots serve (`git archive c0769bf2`). */
export const BEFORE_PRODUCT_COMMIT =
  'c0769bf28b7e15b60dbf1fc58c90f00e3b9ce7a5';

/** Product commit the After screenshots serve (`git archive b87f25e6`). */
export const AFTER_PRODUCT_COMMIT =
  'b87f25e61d65a6627910eb43d9b012ee14363184';

/**
 * Aggregate sha256 over `BEFORE_PRODUCT_TREE_FILES`: paths sorted, each file
 * contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const BEFORE_PRODUCT_TREE_SHA256 =
  '2ff8b5ce7858034c7c40fa26cde0d85b41bb24539b125adb4b08c84e8a4ee99a';

/**
 * Aggregate sha256 over `AFTER_PRODUCT_TREE_FILES`: paths sorted, each file
 * contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const AFTER_PRODUCT_TREE_SHA256 =
  'b80f65aa1ccc21ddf29c6b455f442b4e170ac5541d9c060447cf59a1b2318117';

const EVIDENCE_DIR = dirname(fileURLToPath(import.meta.url));

/** Committed per-file manifests, usable inside the capture container without git. */
export const BEFORE_PRODUCT_TREE_MANIFEST_PATH = join(
  EVIDENCE_DIR,
  'before-product-tree.json',
);

export const AFTER_PRODUCT_TREE_MANIFEST_PATH = join(
  EVIDENCE_DIR,
  'after-product-tree.json',
);

/**
 * Per-file sha256 of a pinned product tree, keyed by POSIX path.
 *
 * The JSON manifest is the single source of truth. The shared reader validates
 * its commit label, per-file entries, aggregate digest and file count at load
 * time, so the module cannot silently drift from the evidence file it
 * advertises.
 */
function readPinnedProductTree(manifestPath, commit, sha256, label) {
  return readProductTreeManifest(manifestPath, {
    expectedCommit: commit,
    expectedSha256: sha256,
    label,
  }).files;
}

export const BEFORE_PRODUCT_TREE_FILES = Object.freeze(
  readPinnedProductTree(
    BEFORE_PRODUCT_TREE_MANIFEST_PATH,
    BEFORE_PRODUCT_COMMIT,
    BEFORE_PRODUCT_TREE_SHA256,
    'evidence/plan-716-records/before-product-tree.json',
  ),
);

export const AFTER_PRODUCT_TREE_FILES = Object.freeze(
  readPinnedProductTree(
    AFTER_PRODUCT_TREE_MANIFEST_PATH,
    AFTER_PRODUCT_COMMIT,
    AFTER_PRODUCT_TREE_SHA256,
    'evidence/plan-716-records/after-product-tree.json',
  ),
);

/** The pinned Before manifest and its aggregate digest as one value. */
export const BEFORE_PRODUCT_TREE = Object.freeze({
  sha256: BEFORE_PRODUCT_TREE_SHA256,
  files: BEFORE_PRODUCT_TREE_FILES,
});

/** The pinned After manifest and its aggregate digest as one value. */
export const AFTER_PRODUCT_TREE = Object.freeze({
  sha256: AFTER_PRODUCT_TREE_SHA256,
  files: AFTER_PRODUCT_TREE_FILES,
});

const PINNED_LANES = {
  before: {
    commit: BEFORE_PRODUCT_COMMIT,
    sha256: BEFORE_PRODUCT_TREE_SHA256,
    tree: BEFORE_PRODUCT_TREE,
    name: '#716 Before',
  },
  after: {
    commit: AFTER_PRODUCT_COMMIT,
    sha256: AFTER_PRODUCT_TREE_SHA256,
    tree: AFTER_PRODUCT_TREE,
    name: '#716 After',
  },
};

/** Drift and restore wording shared by the capture guard and the CLI. */
function pinnedTreeOptions(root, lane) {
  const pinned = PINNED_LANES[lane];
  const short = pinned.commit.slice(0, 8);
  return {
    commit: pinned.commit,
    label: `the pinned ${pinned.name} product tree (${pinned.commit})`,
    recovery:
      `Check out \`git archive ${short}\` or update the pinned commit, ` +
      'manifest and digest together before re-capturing.',
    ...(root === undefined
      ? {}
      : {
          prepareCommand: `git archive ${short} | tar -x -C ${root}`,
        }),
  };
}

/**
 * Fail before building unless `root` is exactly the pinned product tree.
 *
 * `lane` selects the Before or After pin; `expected` defaults to that lane's
 * manifest, and tests may pass a small fixture manifest. The error lists every
 * added / removed / modified path and how to restore the recorded tree, so
 * callers can fix the checkout instead of re-labelling a drifted build.
 */
export function assertProductTree(root, expected, lane = 'after') {
  if (lane !== 'before' && lane !== 'after') {
    throw new Error(
      `Unknown product-tree lane ${JSON.stringify(lane)}; expected ` +
        '"before" or "after".',
    );
  }
  const pinned = PINNED_LANES[lane];
  return assertSharedProductTree(
    root,
    expected ?? pinned.tree,
    pinnedTreeOptions(root, lane),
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

/** Resolve the pinned lane a CLI invocation describes. */
function parseLane(value) {
  if (value !== 'before' && value !== 'after') {
    throw new Error(
      `Unknown --lane ${JSON.stringify(value)}; expected "before" or "after".`,
    );
  }
  return value;
}

/**
 * Resolve the value of `--lane` / `--lane=`; a missing value is a usage error
 * instead of a silent fallback to the After lane.
 */
function parseLaneFlag(value) {
  if (value === undefined || value === '' || value.startsWith('--')) {
    throw new Error('--lane needs a value: "before" or "after".');
  }
  return parseLane(value);
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  try {
    const args = process.argv.slice(2);
    const manifest = args.includes('--manifest');
    let lane = 'after';
    const positional = [];
    for (let index = 0; index < args.length; index += 1) {
      const argument = args[index];
      if (argument === '--manifest') {
        continue;
      }
      if (argument === '--lane') {
        lane = parseLaneFlag(args[index + 1]);
        index += 1;
      } else if (argument.startsWith('--lane=')) {
        lane = parseLaneFlag(argument.slice('--lane='.length));
      } else if (argument.startsWith('--')) {
        throw new Error(`Unknown option ${argument}.`);
      } else {
        positional.push(argument);
      }
    }
    if (positional.length > 1) {
      throw new Error(
        `Expected one archive root, got ${positional.length}: ` +
          positional.join(', '),
      );
    }
    const root = resolve(positional[0] ?? process.cwd());
    const pinned = PINNED_LANES[lane];
    // Compute once and reuse the snapshot for both stdout and the drift check:
    // a second hash could describe a different tree and let drift exit 0.
    const actual = computeProductTreeDigest(root, pinnedTreeOptions(root, lane));
    const payload = createProductTreeManifest(root, pinned.commit, { actual });
    console.log(
      JSON.stringify(manifest ? payload : { root, ...payload }, null, 2),
    );
    assertSharedProductTree(root, pinned.tree, {
      ...pinnedTreeOptions(root, lane),
      actual,
    });
  } catch (error) {
    console.error(
      `evidence/plan-716-records/provenance.mjs: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    process.exitCode = 1;
  }
}
