#!/usr/bin/env node
/**
 * Product-tree provenance for the #1314 Before / After evidence.
 *
 * The fixed capture container mounts this worktree at `/work`, but a linked
 * worktree's `.git` file points at the common gitdir outside that mount, so
 * `git rev-parse HEAD` is not usable while the screenshots are taken. The
 * capture script therefore refuses to build unless both prepared archives match
 * the committed product-tree manifests in this directory.
 *
 * The hashing, diffing, manifest validation and CLI live in
 * `scripts/lib/product-tree-provenance.mjs` (Issue #972); this module only pins
 * #1314's Before / After product commits and the aggregate digests of
 * `before-product-tree.json` / `after-product-tree.json`.
 *
 * The manifests are `git archive c304abcd` (the Issue's starting main, with
 * snake's legacy single `snake.highscore` key and no best-score HUD in tetris)
 * and `git archive 34bc2745` (the pinned product commit with per-difficulty best
 * scores in both Snake and Tetris), filtered to the shared product roots and
 * committed as `before-product-tree.json` / `after-product-tree.json`, so the
 * checks never depend on git history inside the capture container. Test files
 * are excluded because Vite never bundles them and evidence commits themselves
 * edit `src/**` test sources.
 *
 * Re-check one pinned tree with:
 *
 *   node evidence/plan-1314/provenance.mjs <archive-root> --lane before
 *   node evidence/plan-1314/provenance.mjs <archive-root> --lane after
 *
 * prints `{ "root": ..., "productTreeSha256": ..., "fileCount": ..., "files" }`
 * and exits non-zero when the tree drifts from the pinned manifest. Add
 * `--manifest` to print exactly the committed manifest (no `root` field), so an
 * expanded archive can reproduce the committed file byte for byte. Stdout is
 * only the pinned manifest when the exit code is 0; on drift it still prints
 * the actual tree so callers can diff it, but must not treat it as the
 * committed manifest.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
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
  diffProductTree,
  digestProductTreeFiles,
};

/** Before product commit the baseline screenshots serve (`git archive c304abcd`). */
export const BEFORE_PRODUCT_COMMIT =
  'c304abcd9914dae5b18b99178b43da2b229076b7';

/** After product commit the change screenshots serve (`git archive 34bc2745`). */
export const AFTER_PRODUCT_COMMIT =
  '34bc274505cd8a2423053661e43cc04b4f97c7aa';

/** Short forms used in prose. */
export const BEFORE_PRODUCT_SHORT = 'c304abcd';
export const AFTER_PRODUCT_SHORT = '34bc2745';

/**
 * Aggregate sha256 over `BEFORE_PRODUCT_TREE_FILES`: paths sorted, each file
 * contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const BEFORE_PRODUCT_TREE_SHA256 =
  '4857972acc947b4f20af15b48150fca7ee0a33ea460b812cef31b167ee71b9df';

/**
 * Aggregate sha256 over `AFTER_PRODUCT_TREE_FILES`: paths sorted, each file
 * contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const AFTER_PRODUCT_TREE_SHA256 =
  '5cbcb87985274662b7a49697a881c1d7179d550b10176a353b12f5cc29032881';

/** Number of product-tree files in the pinned trees. */
export const BEFORE_FILE_COUNT = 156;
export const AFTER_FILE_COUNT = 157;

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

/**
 * Per-file sha256 of the pinned product tree, keyed by POSIX path.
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

export const BEFORE_PRODUCT_TREE_FILES = Object.freeze(
  readPinnedProductTree(
    BEFORE_PRODUCT_TREE_MANIFEST_PATH,
    BEFORE_PRODUCT_COMMIT,
    BEFORE_PRODUCT_TREE_SHA256,
    'evidence/plan-1314/before-product-tree.json',
  ),
);

export const AFTER_PRODUCT_TREE_FILES = Object.freeze(
  readPinnedProductTree(
    AFTER_PRODUCT_TREE_MANIFEST_PATH,
    AFTER_PRODUCT_COMMIT,
    AFTER_PRODUCT_TREE_SHA256,
    'evidence/plan-1314/after-product-tree.json',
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

/** Drift and restore wording shared by the capture guards and the CLI. */
function pinnedTreeOptions(root, { name, commit }) {
  return {
    commit,
    label: `the pinned #1314 ${name} product tree (${commit})`,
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
 * Fail before building unless `root` is exactly the pinned Before product tree.
 */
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

/**
 * Fail before building unless `root` is exactly the pinned After product tree.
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
 * Prove both lanes inside one call.
 *
 * The two checks always run even when the first drifts, so a capture aborted by
 * one bad archive still reports every drifted path from both lanes instead of
 * hiding the second failure.
 */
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
 * The manifests already prove byte identity; these markers catch a broken pin
 * that accidentally records the same tree for both phases. They intentionally
 * live with provenance so both the capture preflight and the guard tests can
 * exercise the exact same implementation on temporary fixtures.
 */
export function assertPhaseMarkers(root, phase) {
  const snake = readFileSync(join(root, 'src/games/snake/snake-view.ts'), 'utf8');
  const tetris = readFileSync(
    join(root, 'src/games/tetris/tetris-view.ts'),
    'utf8',
  );
  const bestScores = join(root, 'src', 'share', 'best-scores.ts');
  if (phase === 'before') {
    if (existsSync(bestScores)) {
      throw new Error(
        `before: ${root} src/share/best-scores.ts should not exist.`,
      );
    }
    if (
      snake.includes('readBestScore') ||
      snake.includes('recordBestScore') ||
      snake.includes('best-scores')
    ) {
      throw new Error(
        `before: ${root} snake view already uses the shared tiered best-score contract.`,
      );
    }
    if (!snake.includes("'snake.highscore'")) {
      throw new Error(
        `before: ${root} snake view is missing the legacy single best-score marker.`,
      );
    }
    if (
      tetris.includes('readBestScore') ||
      tetris.includes('recordBestScore') ||
      tetris.includes('best-scores') ||
      tetris.includes('data-testid="best"') ||
      tetris.includes('<dt>最高分</dt>')
    ) {
      throw new Error(
        `before: ${root} tetris view already renders the best-score HUD.`,
      );
    }
    if (
      !snake.includes('data-testid="best"') ||
      !snake.includes('data-testid="difficulty-selector"') ||
      !tetris.includes('data-testid="difficulty-selector"')
    ) {
      throw new Error(
        `before: ${root} game views are missing the difficulty selector or snake best-score HUD contract.`,
      );
    }
    return;
  }
  if (phase !== 'after') {
    throw new Error(`unknown phase ${JSON.stringify(phase)}`);
  }
  if (!existsSync(bestScores)) {
    throw new Error(`after: ${root} is missing src/share/best-scores.ts.`);
  }
  const sharedContract = readFileSync(bestScores, 'utf8');
  if (
    !sharedContract.includes('export function readBestScore') ||
    !sharedContract.includes('export function recordBestScore')
  ) {
    throw new Error(
      `after: ${root} src/share/best-scores.ts is missing the shared best-score contract.`,
    );
  }
  if (
    !snake.includes('readBestScore') ||
    !snake.includes('recordBestScore') ||
    !snake.includes('data-testid="best"') ||
    !snake.includes('最高分') ||
    !snake.includes('data-testid="difficulty-selector"')
  ) {
    throw new Error(
      `after: ${root} snake view is missing the tiered best-score contract.`,
    );
  }
  if (
    !tetris.includes('readBestScore') ||
    !tetris.includes('recordBestScore') ||
    !tetris.includes('data-testid="best"') ||
    !tetris.includes('最高分') ||
    !tetris.includes('data-testid="difficulty-selector"')
  ) {
    throw new Error(
      `after: ${root} tetris view is missing the best-score HUD or difficulty selector contract.`,
    );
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
        throw new Error('--lane needs "before" or "after".');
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
      `--lane must be "before" or "after", got ${JSON.stringify(laneName)}.`,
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
    assertSharedProductTree(root, lane.tree, { ...options, actual });
  } catch (error) {
    console.error(
      `evidence/plan-1314/provenance.mjs: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    process.exitCode = 1;
  }
}
