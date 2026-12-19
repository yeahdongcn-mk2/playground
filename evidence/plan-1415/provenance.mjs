#!/usr/bin/env node
/**
 * Product-tree provenance for the #1415 / t1 Before / After evidence.
 *
 * The fixed capture container mounts this worktree at `/work`, but a linked
 * worktree's `.git` file points at the common gitdir outside that mount, so
 * `git rev-parse HEAD` is not usable while the screenshots are taken. The
 * capture script therefore refuses to build unless both prepared archives match
 * the committed product-tree manifests in this directory.
 *
 * The hashing, diffing, manifest validation and CLI live in
 * `scripts/lib/product-tree-provenance.mjs` (Issue #972); this module only pins
 * #1415's Before / After product commits and the aggregate digests of
 * `before-product-tree.json` / `after-product-tree.json`.
 *
 * The manifests are `git archive 9a4d61d5` (the Issue's starting main, before
 * the shared achievement settlement existed, so none of the six game
 * settlements have achievement feedback and the achievements wall has no
 * next-badge block) and `git archive 405b4cc6` (the final head at the start of
 * the #1415 closeout: it contains the shared feedback contract wired into all
 * six game settlements and the achievements wall next-badge block; the
 * closeout itself only edits evidence / docs / tests, so its final head keeps
 * this product tree), filtered to the shared product roots and committed as
 * `before-product-tree.json` / `after-product-tree.json`, so the checks never
 * depend on git history inside the capture container. Test files are excluded
 * because Vite never bundles them and evidence commits themselves edit
 * `src/**` test sources.
 *
 * Re-check one pinned tree with:
 *
 *   node evidence/plan-1415/provenance.mjs <archive-root> --lane before
 *   node evidence/plan-1415/provenance.mjs <archive-root> --lane after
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

/** Before product commit the baseline screenshots serve (`git archive 9a4d61d5`). */
export const BEFORE_PRODUCT_COMMIT =
  '9a4d61d5416d86e600fb17d0a9665491eb2cb27c';

/** After product commit the change screenshots serve (`git archive 405b4cc6`). */
export const AFTER_PRODUCT_COMMIT =
  '405b4cc647cc8df331622864ad167699a5181589';

/** Short forms used in prose. */
export const BEFORE_PRODUCT_SHORT = '9a4d61d5';
export const AFTER_PRODUCT_SHORT = '405b4cc6';

/**
 * Aggregate sha256 over `BEFORE_PRODUCT_TREE_FILES`: paths sorted, each file
 * contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const BEFORE_PRODUCT_TREE_SHA256 =
  'b4eb1bd707394196b94fffd3b84494ae6d62ec00b8faba8e6e7881aa28337e57';

/**
 * Aggregate sha256 over `AFTER_PRODUCT_TREE_FILES`: paths sorted, each file
 * contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const AFTER_PRODUCT_TREE_SHA256 =
  '1d4e865989abd302e89dd242eb0eac9c52d1fa88b717eb4ec7d24aa2e7235480';

/** Number of product-tree files in the pinned trees. */
export const BEFORE_FILE_COUNT = 158;
export const AFTER_FILE_COUNT = 161;

/** The six game settlement views this evidence lane covers. */
export const SETTLEMENT_GAME_VIEWS = Object.freeze({
  snake: 'src/games/snake/snake-view.ts',
  tetris: 'src/games/tetris/tetris-view.ts',
  '2048': 'src/games/2048/view.ts',
  breakout: 'src/games/breakout/view.ts',
  minesweeper: 'src/games/minesweeper/view.ts',
  'zhen-sha': 'src/games/zhen-sha/zhen-sha-view.ts',
});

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
    'evidence/plan-1415/before-product-tree.json',
  ),
);

export const AFTER_PRODUCT_TREE_FILES = Object.freeze(
  readPinnedProductTree(
    AFTER_PRODUCT_TREE_MANIFEST_PATH,
    AFTER_PRODUCT_COMMIT,
    AFTER_PRODUCT_TREE_SHA256,
    'evidence/plan-1415/after-product-tree.json',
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
    label: `the pinned #1415 ${name} product tree (${commit})`,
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
 * that accidentally records the same tree for both phases. They live with
 * provenance so both the capture preflight and guard tests can exercise the
 * exact same implementation on temporary fixtures.
 */
export function assertPhaseMarkers(root, phase) {
  if (phase !== 'before' && phase !== 'after') {
    throw new Error(`unknown phase ${JSON.stringify(phase)}`);
  }
  const views = {};
  for (const [gameId, relativePath] of Object.entries(SETTLEMENT_GAME_VIEWS)) {
    const absolutePath = join(root, relativePath);
    if (!existsSync(absolutePath)) {
      throw new Error(`${phase}: ${root} is missing ${relativePath}.`);
    }
    views[gameId] = readFileSync(absolutePath, 'utf8');
  }
  const achievementsPath = join(root, 'src/app/achievements-page.ts');
  if (!existsSync(achievementsPath)) {
    throw new Error(`${phase}: ${root} is missing src/app/achievements-page.ts.`);
  }
  const page = readFileSync(achievementsPath, 'utf8');
  const settlementPath = join(root, 'src/games/achievement-settlement.ts');
  const feedbackPath = join(root, 'src/share/achievement-feedback.ts');
  const baselineMarkers = {
    snake: ['createChallengeSettlement', 'recordReportCard', 'overlay-actions'],
    tetris: ['createChallengeSettlement', 'recordReportCard', 'overlay-actions'],
    '2048': ['createChallengeSettlement', 'recordReportCard', 'overlay-actions'],
    breakout: ['createChallengeSettlement', 'recordReportCard', 'overlay-actions'],
    minesweeper: [
      'ensureSettlementActions',
      'createChallengeSettlement',
      'recordReportCard',
      'data-testid="overlay-actions"',
    ],
    'zhen-sha': [
      'createChallengeSettlement',
      'recordReportCard',
      'zhen-sha-overlay-actions',
      'data-testid="overlay-restart"',
      'createGhostLinkAction',
    ],
  };
  for (const [gameId, markers] of Object.entries(baselineMarkers)) {
    for (const marker of markers) {
      if (!views[gameId].includes(marker)) {
        throw new Error(
          `${phase}: ${root} ${gameId} view is missing the baseline settlement marker ${JSON.stringify(marker)}.`,
        );
      }
    }
  }
  if (
    !(
      page.includes("'achievements-page'") ||
      page.includes('data-testid="achievements-page"')
    ) ||
    !page.includes('data-testid="achievements-summary"') ||
    !page.includes('ACHIEVEMENT_CATALOG')
  ) {
    throw new Error(
      `${phase}: ${root} achievements wall is missing the baseline wall markers.`,
    );
  }
  const achievementMarkers = [
    'createAchievementSettlement',
    'readAchievementProgressSnapshot',
    'hasRecordedAchievementProgress',
    'achievementSettlement',
  ];
  const nextBadgeMarkers = [
    'achievement-next',
    'nextAchievement',
    'achievements-page__next',
    '18 枚徽章已全部解锁',
    '还差',
  ];
  if (phase === 'before') {
    if (existsSync(settlementPath)) {
      throw new Error(
        `before: ${root} src/games/achievement-settlement.ts should not exist.`,
      );
    }
    if (existsSync(feedbackPath)) {
      throw new Error(
        `before: ${root} src/share/achievement-feedback.ts should not exist.`,
      );
    }
    for (const [gameId, view] of Object.entries(views)) {
      for (const marker of achievementMarkers) {
        if (view.includes(marker)) {
          throw new Error(
            `before: ${root} ${gameId} view already contains the achievement settlement marker ${JSON.stringify(marker)}.`,
          );
        }
      }
    }
    for (const marker of nextBadgeMarkers) {
      if (page.includes(marker)) {
        throw new Error(
          `before: ${root} achievements wall already contains the next-badge marker ${JSON.stringify(marker)}.`,
        );
      }
    }
    return;
  }
  if (!existsSync(settlementPath)) {
    throw new Error(
      `after: ${root} is missing src/games/achievement-settlement.ts.`,
    );
  }
  const settlement = readFileSync(settlementPath, 'utf8');
  for (const marker of [
    'export function createAchievementSettlement',
    "element.dataset.testid = 'achievement-feedback'",
    "nextRow.dataset.testid = 'achievement-next'",
    'newlyUnlockedAchievements',
    'nextAchievement',
  ]) {
    if (!settlement.includes(marker)) {
      throw new Error(
        `after: ${root} src/games/achievement-settlement.ts is missing ${JSON.stringify(marker)}.`,
      );
    }
  }
  if (!existsSync(feedbackPath)) {
    throw new Error(
      `after: ${root} is missing src/share/achievement-feedback.ts.`,
    );
  }
  const sharedContract = readFileSync(feedbackPath, 'utf8');
  if (
    !sharedContract.includes('export function nextAchievement') ||
    !sharedContract.includes('export function achievementUnit')
  ) {
    throw new Error(
      `after: ${root} src/share/achievement-feedback.ts is missing the shared next-achievement contract.`,
    );
  }
  for (const [gameId, view] of Object.entries(views)) {
    for (const marker of achievementMarkers) {
      if (!view.includes(marker)) {
        throw new Error(
          `after: ${root} ${gameId} view is missing the achievement settlement marker ${JSON.stringify(marker)}.`,
        );
      }
    }
  }
  for (const marker of [
    'nextAchievement',
    'data-testid="achievement-next"',
    'data-state="in-progress"',
    'data-state="complete"',
    'achievements-page__next',
    '18 枚徽章已全部解锁',
    '还差',
  ]) {
    if (!page.includes(marker)) {
      throw new Error(
        `after: ${root} achievements wall is missing the next-badge marker ${JSON.stringify(marker)}.`,
      );
    }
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
      `evidence/plan-1415/provenance.mjs: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    process.exitCode = 1;
  }
}
