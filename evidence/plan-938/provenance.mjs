#!/usr/bin/env node
/**
 * Product-tree provenance for the #938 Before / After evidence.
 *
 * #938 needs three product trees: the `before-route` baseline `d3324d11`, the
 * `before-focus` baseline `da847c97`, and the `after` product commit
 * `1607a6b7`. The fixed capture container mounts this worktree at `/work`, but
 * a linked worktree's `.git` file points at the common gitdir outside that
 * mount, so `git rev-parse HEAD` is not usable while the screenshots are taken.
 * Passing `--after-commit` alone would therefore only be a label: a different
 * checkout, or uncommitted product edits, could be built and still be recorded
 * as that commit.
 *
 * The hashing, diffing, manifest validation and commit-label checks live in
 * `scripts/lib/product-tree-provenance.mjs` (Issue #972); this module only pins
 * #938's three product commits and the aggregate digests of
 * `before-route-product-tree.json`, `before-focus-product-tree.json` and
 * `after-product-tree.json`. `capture.mjs` calls `assertProductTrees` to refuse
 * to build any archive tree whose digest differs from the pinned value, and
 * `assertRecordedAfterCommit` to require an explicit `--after-commit` (or an
 * optional `.plan/plan-938-after-commit` marker) to equal the pinned After
 * commit, so the recorded commit label cannot drift from the built product
 * sources. Test files are excluded because Vite never bundles them and
 * evidence commits themselves edit `src/**` test sources.
 *
 * The manifests are `git archive d3324d11`, `git archive da847c97` and
 * `git archive 1607a6b7` filtered to the shared product roots and committed as
 * the three JSON files above, so the checks never depend on git history inside
 * the capture container. Re-check one pinned tree with:
 *
 *   node evidence/plan-938/provenance.mjs <archive-root> --lane before-route
 *   node evidence/plan-938/provenance.mjs <archive-root> --lane before-focus
 *   node evidence/plan-938/provenance.mjs <archive-root> --lane after
 *
 * prints `{ "root": ..., "productTreeSha256": ..., "fileCount": ..., "files" }`
 * and exits non-zero when the tree drifts from the pinned manifest. Add
 * `--manifest` to print exactly the committed manifest (no `root` field), so an
 * expanded archive can reproduce the committed file byte for byte. Stdout is
 * only the pinned manifest when the exit code is 0; on drift it still prints
 * the actual tree so callers can diff it, but must not treat it as the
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

const EVIDENCE_DIR = dirname(fileURLToPath(import.meta.url));

export {
  PRODUCT_TREE_ROOTS,
  computeProductTreeDigest,
  diffProductTree,
  digestProductTreeFiles,
};

/** Route baseline product commit (`git archive d3324d11`). */
export const ROUTE_BEFORE_PRODUCT_COMMIT =
  'd3324d11d16d1c6fe3a9baf7b1b00b9c7e6c836c';

/** Focus baseline product commit (`git archive da847c97`). */
export const FOCUS_BEFORE_PRODUCT_COMMIT =
  'da847c977a4ba390db14747b201fb7b0edc0f4f3';

/** After product commit the change screenshots serve (`git archive 1607a6b7`). */
export const AFTER_PRODUCT_COMMIT =
  '1607a6b7359be575ca92d3f74ac52138bd096bbe';

/**
 * Aggregate sha256 over `ROUTE_BEFORE_PRODUCT_TREE_FILES`: paths sorted, each
 * file contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const ROUTE_BEFORE_PRODUCT_TREE_SHA256 =
  'dbd6d7fcae94c0a49dff40b0cd07cf9e1fd2c7b9abfffbb6157553afa97367ab';

/**
 * Aggregate sha256 over `FOCUS_BEFORE_PRODUCT_TREE_FILES`: paths sorted, each
 * file contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const FOCUS_BEFORE_PRODUCT_TREE_SHA256 =
  '0726d3f792d23cef9841feebad802d240e1d1cc111b0c8c7f2782ef759c85f06';

/**
 * Aggregate sha256 over `AFTER_PRODUCT_TREE_FILES`: paths sorted, each file
 * contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const AFTER_PRODUCT_TREE_SHA256 =
  'd1579a4fb64cd9a5a0ca5e5dd62c626118bebb514c2c1c533d564350e4fd1d7d';

/** Committed route-baseline manifest, usable inside the container without git. */
export const ROUTE_BEFORE_PRODUCT_TREE_MANIFEST_PATH = join(
  EVIDENCE_DIR,
  'before-route-product-tree.json',
);

/** Committed focus-baseline manifest, usable inside the container without git. */
export const FOCUS_BEFORE_PRODUCT_TREE_MANIFEST_PATH = join(
  EVIDENCE_DIR,
  'before-focus-product-tree.json',
);

/** Committed After manifest, usable inside the container without git. */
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
function readPinnedProductTree(path, commit, expectedSha256, label) {
  return readProductTreeManifest(path, {
    expectedCommit: commit,
    expectedSha256,
    label,
  }).files;
}

export const ROUTE_BEFORE_PRODUCT_TREE_FILES = Object.freeze(
  readPinnedProductTree(
    ROUTE_BEFORE_PRODUCT_TREE_MANIFEST_PATH,
    ROUTE_BEFORE_PRODUCT_COMMIT,
    ROUTE_BEFORE_PRODUCT_TREE_SHA256,
    'evidence/plan-938/before-route-product-tree.json',
  ),
);

export const FOCUS_BEFORE_PRODUCT_TREE_FILES = Object.freeze(
  readPinnedProductTree(
    FOCUS_BEFORE_PRODUCT_TREE_MANIFEST_PATH,
    FOCUS_BEFORE_PRODUCT_COMMIT,
    FOCUS_BEFORE_PRODUCT_TREE_SHA256,
    'evidence/plan-938/before-focus-product-tree.json',
  ),
);

export const AFTER_PRODUCT_TREE_FILES = Object.freeze(
  readPinnedProductTree(
    AFTER_PRODUCT_TREE_MANIFEST_PATH,
    AFTER_PRODUCT_COMMIT,
    AFTER_PRODUCT_TREE_SHA256,
    'evidence/plan-938/after-product-tree.json',
  ),
);

/** The pinned route-baseline manifest and its aggregate digest as one value. */
export const ROUTE_BEFORE_PRODUCT_TREE = Object.freeze({
  sha256: ROUTE_BEFORE_PRODUCT_TREE_SHA256,
  files: ROUTE_BEFORE_PRODUCT_TREE_FILES,
});

/** The pinned focus-baseline manifest and its aggregate digest as one value. */
export const FOCUS_BEFORE_PRODUCT_TREE = Object.freeze({
  sha256: FOCUS_BEFORE_PRODUCT_TREE_SHA256,
  files: FOCUS_BEFORE_PRODUCT_TREE_FILES,
});

/** The pinned After manifest and its aggregate digest as one value. */
export const AFTER_PRODUCT_TREE = Object.freeze({
  sha256: AFTER_PRODUCT_TREE_SHA256,
  files: AFTER_PRODUCT_TREE_FILES,
});

/** Drift and restore wording shared by the capture guards and the CLI. */
function pinnedTreeOptions(root, { name, commit }) {
  return {
    commit,
    label: `the pinned #938 ${name} product tree (${commit})`,
    recovery:
      `Check out \`git archive ${commit.slice(0, 8)}\` or update the pinned ` +
      'commit, manifest and digest together before re-capturing.',
    ...(root === undefined
      ? {}
      : {
          prepareCommand: `git archive ${commit.slice(0, 8)} | tar -x -C ${root}`,
        }),
  };
}

/**
 * Fail before building unless `root` is exactly the pinned route baseline.
 *
 * `expected` defaults to `ROUTE_BEFORE_PRODUCT_TREE`; tests may pass a small
 * fixture manifest, but the capture path always relies on the default pin. The
 * error lists every added / removed / modified path and how to restore the
 * recorded tree, so callers can fix the archive instead of re-labelling a
 * drifted build.
 */
export function assertRouteBeforeProductTree(
  root,
  expected = ROUTE_BEFORE_PRODUCT_TREE,
  options = {},
) {
  return assertSharedProductTree(root, expected, {
    ...pinnedTreeOptions(root, {
      name: 'Before-route',
      commit: ROUTE_BEFORE_PRODUCT_COMMIT,
    }),
    ...options,
  });
}

/**
 * Fail before building unless `root` is exactly the pinned focus baseline.
 *
 * `expected` defaults to `FOCUS_BEFORE_PRODUCT_TREE`; tests may pass a small
 * fixture manifest, but the capture path always relies on the default pin.
 */
export function assertFocusBeforeProductTree(
  root,
  expected = FOCUS_BEFORE_PRODUCT_TREE,
  options = {},
) {
  return assertSharedProductTree(root, expected, {
    ...pinnedTreeOptions(root, {
      name: 'Before-focus',
      commit: FOCUS_BEFORE_PRODUCT_COMMIT,
    }),
    ...options,
  });
}

/**
 * Fail before building unless `root` is exactly the pinned After product tree.
 *
 * `expected` defaults to `AFTER_PRODUCT_TREE`; tests may pass a small fixture
 * manifest, but the capture path always relies on the default pin.
 */
export function assertAfterProductTree(
  root,
  expected = AFTER_PRODUCT_TREE,
  options = {},
) {
  return assertSharedProductTree(root, expected, {
    ...pinnedTreeOptions(root, {
      name: 'After',
      commit: AFTER_PRODUCT_COMMIT,
    }),
    ...options,
  });
}

/**
 * Prove all three lanes inside one call.
 *
 * The checks always run even when the first drifts, so a capture aborted by
 * one bad archive still reports every drifted path from all three lanes
 * instead of hiding the later failures. Optional `*Actual` snapshot digests are
 * reused so a caller that already hashed the trees does not hash them again
 * before building.
 */
export function assertProductTrees({
  routeBeforeRoot,
  focusBeforeRoot,
  afterRoot,
  routeBeforeActual,
  focusBeforeActual,
  afterActual,
} = {}) {
  const failures = [];
  const run = (assert) => {
    try {
      return assert();
    } catch (error) {
      failures.push(error instanceof Error ? error : new Error(String(error)));
      return null;
    }
  };
  const beforeRoute = run(() =>
    assertRouteBeforeProductTree(
      routeBeforeRoot,
      ROUTE_BEFORE_PRODUCT_TREE,
      routeBeforeActual === undefined ? {} : { actual: routeBeforeActual },
    ),
  );
  const beforeFocus = run(() =>
    assertFocusBeforeProductTree(
      focusBeforeRoot,
      FOCUS_BEFORE_PRODUCT_TREE,
      focusBeforeActual === undefined ? {} : { actual: focusBeforeActual },
    ),
  );
  const after = run(() =>
    assertAfterProductTree(
      afterRoot,
      AFTER_PRODUCT_TREE,
      afterActual === undefined ? {} : { actual: afterActual },
    ),
  );
  if (failures.length > 0) {
    throw new Error(
      `Product tree provenance failed for ${failures.length} lane(s):\n\n` +
        failures.map((error) => error.message).join('\n\n'),
    );
  }
  return { beforeRoute, beforeFocus, after };
}

/**
 * Validate the `--after-commit` flag (or the optional marker) against the
 * pinned product commit.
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

const LANES = Object.freeze({
  'before-route': {
    name: 'Before-route',
    commit: ROUTE_BEFORE_PRODUCT_COMMIT,
    tree: ROUTE_BEFORE_PRODUCT_TREE,
  },
  'before-focus': {
    name: 'Before-focus',
    commit: FOCUS_BEFORE_PRODUCT_COMMIT,
    tree: FOCUS_BEFORE_PRODUCT_TREE,
  },
  after: {
    name: 'After',
    commit: AFTER_PRODUCT_COMMIT,
    tree: AFTER_PRODUCT_TREE,
  },
});

/** Parse `--lane <name>`, `--manifest` and one positional root. */
function parseCliArgs(argv) {
  let laneName = 'after';
  let manifestOnly = false;
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--manifest') {
      manifestOnly = true;
    } else if (argument === '--lane') {
      const value = argv[index + 1];
      if (value === undefined || value === '') {
        throw new Error(
          '--lane needs "before-route", "before-focus" or "after".',
        );
      }
      laneName = value;
      index += 1;
    } else if (argument.startsWith('--lane=')) {
      laneName = argument.slice('--lane='.length);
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
  const lane = LANES[laneName];
  if (lane === undefined) {
    throw new Error(
      '--lane must be "before-route", "before-focus" or "after", got ' +
        `${JSON.stringify(laneName)}.`,
    );
  }
  return {
    root: resolve(positional[0] ?? process.cwd()),
    lane,
    manifestOnly,
  };
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  try {
    const { root, lane, manifestOnly } = parseCliArgs(process.argv.slice(2));
    const options = pinnedTreeOptions(root, lane);
    // Compute once and reuse the snapshot for both stdout and the drift check:
    // a second hash could describe a different tree and let drift exit 0.
    const actual = computeProductTreeDigest(root, options);
    const payload = createProductTreeManifest(root, lane.commit, { actual });
    console.log(
      JSON.stringify(manifestOnly ? payload : { root, ...payload }, null, 2),
    );
    assertSharedProductTree(root, lane.tree, {
      ...options,
      actual,
    });
  } catch (error) {
    console.error(
      `evidence/plan-938/provenance.mjs: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    process.exitCode = 1;
  }
}
