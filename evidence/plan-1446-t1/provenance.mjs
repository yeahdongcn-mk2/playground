#!/usr/bin/env node
/**
 * Product-tree provenance for the #1446/t1 Breakout settlement-mask evidence.
 *
 * The fixed capture container mounts this worktree at `/work`, but a linked
 * worktree's `.git` file points at the common gitdir outside that mount, so
 * `git rev-parse HEAD` is not usable while the screenshots are taken. The
 * capture script therefore refuses to build unless both prepared archives match
 * the committed product-tree manifests in this directory.
 *
 * The hashing, manifest validation and CLI live in
 * `scripts/lib/product-tree-provenance.mjs`; this module pins the two product
 * commits and the aggregate digests of `before-product-tree.json` /
 * `after-product-tree.json`.
 *
 * The Before manifest is `git archive 91ba0db8` (the merge base main the
 * review names as Before, with the settlement mask only inside `@media
 * (max-width: 560px)`). The After manifest is the same main-reachable baseline
 * `git archive 91ba0db8` plus the repository patch
 * `evidence/plan-1446-t1/after-product.patch`, which reconstructs the
 * historical PR #1467 product commit 4b1cee9b (levelclear/gameover overlays are
 * always a fixed scrollable viewport layer).
 *
 * Re-check one pinned tree with:
 *
 *   node evidence/plan-1446-t1/provenance.mjs <archive-root> --lane before
 *   node evidence/plan-1446-t1/provenance.mjs <archive-root> --lane after
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  PRODUCT_TREE_ROOTS,
  assertProductTree as assertSharedProductTree,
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
  createProductTreeManifest,
  diffProductTree,
  digestProductTreeFiles,
};

/** Before product commit: merge base main `91ba0db8` in review comment 4972525294. */
export const BEFORE_PRODUCT_COMMIT =
  '91ba0db8117db49ae19f74964e77eb02b30f9850';

/** After product commit: main-reachable baseline `91ba0db8` plus AFTER_PATCH. */
export const AFTER_PRODUCT_COMMIT = BEFORE_PRODUCT_COMMIT;

/** Repository patch reconstructing the historical PR branch After product tree. */
export const AFTER_PATCH = 'evidence/plan-1446-t1/after-product.patch';
export const AFTER_PATCH_SHA256 =
  '806bb29e9a88ce14970b0c4f14d766c244ab264aee3b248045d61227dc95c661';

/** Short forms used in prose. */
export const BEFORE_PRODUCT_SHORT = '91ba0db8';
export const AFTER_PRODUCT_SHORT = '91ba0db8';

/** Aggregate sha256 over the pinned Before product tree. */
export const BEFORE_PRODUCT_TREE_SHA256 =
  '0c065ab6bf85f8d237524a73fb2a8561043b0e0c07809260faa06bb551b1995f';

/** Aggregate sha256 over the pinned After product tree. */
export const AFTER_PRODUCT_TREE_SHA256 =
  '44cc1fc987e1f9d6edcb36ff787860456401d71cf76415f95f8efad8007e91a0';

/** Number of product-tree files in the pinned trees. */
export const BEFORE_FILE_COUNT = 161;
export const AFTER_FILE_COUNT = 161;

/** Committed Before per-file manifest, usable inside the capture container without git. */
export const BEFORE_PRODUCT_TREE_MANIFEST_PATH = join(
  EVIDENCE_DIR,
  'before-product-tree.json',
);

/** Committed After per-file manifest, usable inside the capture container without git. */
export const AFTER_PRODUCT_TREE_MANIFEST_PATH = join(
  EVIDENCE_DIR,
  'after-product-tree.json',
);

function readPinnedProductTree(path, commit, expectedSha256, label) {
  return readProductTreeManifest(path, {
    expectedCommit: commit,
    expectedSha256,
    label,
  }).files;
}

export const BEFORE_PRODUCT_TREE_FILES = Object.freeze(
  readPinnedProductTree(
    BEFORE_PRODUCT_TREE_MANIFEST_PATH,
    BEFORE_PRODUCT_COMMIT,
    BEFORE_PRODUCT_TREE_SHA256,
    'evidence/plan-1446-t1/before-product-tree.json',
  ),
);

export const AFTER_PRODUCT_TREE_FILES = Object.freeze(
  readPinnedProductTree(
    AFTER_PRODUCT_TREE_MANIFEST_PATH,
    AFTER_PRODUCT_COMMIT,
    AFTER_PRODUCT_TREE_SHA256,
    'evidence/plan-1446-t1/after-product-tree.json',
  ),
);

export const BEFORE_PRODUCT_TREE = Object.freeze({
  sha256: BEFORE_PRODUCT_TREE_SHA256,
  files: BEFORE_PRODUCT_TREE_FILES,
});

export const AFTER_PRODUCT_TREE = Object.freeze({
  sha256: AFTER_PRODUCT_TREE_SHA256,
  files: AFTER_PRODUCT_TREE_FILES,
});

function pinnedTreeOptions(root, { name, commit, patch = null }) {
  const archive = `git archive ${commit.slice(0, 8)} | tar -x -C ${root}`;
  const applyPatch =
    patch === null
      ? ''
      : ` && git apply --unidiff-zero --directory=${root} ${patch}`;
  return {
    commit,
    label: `the pinned #1446/t1 ${name} product tree (${commit}${patch === null ? '' : ` + ${patch}`})`,
    recovery:
      patch === null
        ? `Check out \`git archive ${commit.slice(0, 8)}\` or update the pinned ` +
          'commit, manifest and digest together before re-capturing.'
        : `Check out \`git archive ${commit.slice(0, 8)} | tar -x -C ${root}\` ` +
          `and apply \`${patch}\`, or update the pinned commit, patch, manifest ` +
          'and digest together before re-capturing.',
    ...(root === undefined ? {} : { prepareCommand: `${archive}${applyPatch}` }),
  };
}

export function assertBeforeProductTree(
  root,
  expected = BEFORE_PRODUCT_TREE,
  options = {},
) {
  return assertSharedProductTree(root, expected, {
    ...pinnedTreeOptions(root, {
      name: 'Before',
      commit: BEFORE_PRODUCT_COMMIT,
    }),
    ...options,
  });
}

export function assertAfterProductTree(
  root,
  expected = AFTER_PRODUCT_TREE,
  options = {},
) {
  return assertSharedProductTree(root, expected, {
    ...pinnedTreeOptions(root, {
      name: 'After',
      commit: AFTER_PRODUCT_COMMIT,
      patch: AFTER_PATCH,
    }),
    ...options,
  });
}

export function assertProductTrees({
  beforeRoot,
  afterRoot,
  beforeActual,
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
  const before = run(() =>
    assertBeforeProductTree(
      beforeRoot,
      BEFORE_PRODUCT_TREE,
      beforeActual === undefined ? {} : { actual: beforeActual },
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
  return { before, after };
}

/**
 * Assert that a prepared tree really is the Before or After phase source.
 *
 * The manifests prove byte identity; these markers catch a broken pin that
 * accidentally records the same tree for both phases, and prove the exact
 * settlement-mask change the visual evidence is meant to show.
 */
export function assertPhaseMarkers(root, phase) {
  const css = readFileSync(
    join(root, 'src', 'games', 'breakout', 'breakout.css'),
    'utf8',
  );
  const beforeMarker = 'Narrow-screen settlement:';
  const afterMarker =
    'Settlement takes over the viewport instead of overflowing the stage.';
  if (phase === 'before') {
    if (!css.includes(beforeMarker)) {
      throw new Error(
        `before: ${root} breakout.css is missing the baseline narrow-screen settlement marker.`,
      );
    }
    if (css.includes(afterMarker)) {
      throw new Error(
        `before: ${root} breakout.css already contains the unconditional settlement marker.`,
      );
    }
    return;
  }
  if (phase !== 'after') {
    throw new Error(`unknown phase ${JSON.stringify(phase)}`);
  }
  if (!css.includes(afterMarker)) {
    throw new Error(
      `after: ${root} breakout.css is missing the unconditional settlement marker.`,
    );
  }
  if (css.includes(beforeMarker)) {
    throw new Error(
      `after: ${root} breakout.css still contains the narrow-screen settlement marker.`,
    );
  }
  const settlementRule = css.indexOf(
    '.breakout-game[data-status="levelclear"] .breakout-overlay:not([hidden])',
  );
  const narrowQuery = css.indexOf('@media (max-width: 560px)');
  if (settlementRule < 0) {
    throw new Error(
      `after: ${root} breakout.css is missing the settlement overlay selector.`,
    );
  }
  if (narrowQuery < 0 || settlementRule > narrowQuery) {
    throw new Error(
      `after: ${root} breakout.css settlement rule is not outside the 560px block.`,
    );
  }
  const tests = readFileSync(
    join(root, 'src', 'games', 'breakout', 'view.test.ts'),
    'utf8',
  );
  for (const marker of ['768x640', '667x375', '1280x720', '1024x768', '861x800']) {
    if (!tests.includes(marker)) {
      throw new Error(
        `after: ${root} breakout view.test.ts is missing the ${marker} contract marker.`,
      );
    }
  }
  if (!existsSync(join(root, 'src', 'games', 'breakout', 'view.ts'))) {
    throw new Error(`after: ${root} is missing the breakout view module.`);
  }
}

const LANES = Object.freeze({
  before: {
    name: 'Before',
    commit: BEFORE_PRODUCT_COMMIT,
    tree: BEFORE_PRODUCT_TREE,
  },
  after: {
    name: 'After',
    commit: AFTER_PRODUCT_COMMIT,
    patch: AFTER_PATCH,
    tree: AFTER_PRODUCT_TREE,
  },
});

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
      if (value !== 'before' && value !== 'after') {
        throw new Error('--lane needs "before" or "after".');
      }
      laneName = value;
      index += 1;
    } else if (argument.startsWith('--')) {
      throw new Error(`Unknown option ${argument}.`);
    } else {
      positional.push(argument);
    }
  }
  if (positional.length !== 1) {
    throw new Error(
      `Expected one prepared archive root, got ${positional.length}.`,
    );
  }
  const lane = LANES[laneName];
  return {
    root: positional[0],
    lane,
    manifestOnly,
  };
}

function main(argv) {
  try {
    const { root, lane, manifestOnly } = parseCliArgs(argv);
    const options = pinnedTreeOptions(root, {
      name: lane.name,
      commit: lane.commit,
      patch: lane.patch ?? null,
    });
    const actual = computeProductTreeDigest(root, options);
    assertSharedProductTree(root, lane.tree, { ...options, actual });
    const manifest = createProductTreeManifest(root, lane.commit, { actual });
    console.log(
      JSON.stringify(
        manifestOnly ? manifest : { root, ...manifest },
        null,
        2,
      ),
    );
    return 0;
  } catch (error) {
    console.error(
      `evidence/plan-1446-t1/provenance.mjs: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  process.exitCode = main(process.argv.slice(2));
}
