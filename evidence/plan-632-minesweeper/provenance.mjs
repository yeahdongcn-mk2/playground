#!/usr/bin/env node
/**
 * Product-tree provenance for the frozen #632 Minesweeper evidence.
 *
 * The fixed capture container mounts this worktree at `/work`, but a linked
 * worktree's `.git` file points at the common gitdir outside that mount, so
 * `git rev-parse HEAD` is not usable while screenshots are taken. Passing a
 * commit flag alone would therefore only be a label: a different checkout, or
 * uncommitted product edits, could be built and still be recorded as that
 * commit.
 *
 * The hashing, diffing, manifest validation and commit-label checks live in
 * `scripts/lib/product-tree-provenance.mjs` (Issue #972); this module only pins
 * #632's Before / After product commits and the aggregate digests of
 * `before-product-tree.json` / `after-product-tree.json`.
 * `capture.mjs` calls `assertProductTrees` before any Vite build, so a drifted
 * checkout or baseline archive is refused instead of being captured under an
 * old commit label, and `assertRecordedAfterCommit` requires `--after-commit`
 * to equal the pinned main-reachable After product commit.
 *
 * The lane is frozen: the settlement overlay renders the current wall clock
 * (`timeLabel`) and the exported report card keeps that label, so a re-run
 * cannot reproduce the committed PNG bytes. The five committed PNGs are
 * historical evidence for `b67b488a`, the squash merge of PR #672 on `main`;
 * its product tree is byte-identical to the historical PR branch commit
 * `048cf47e`, which is kept only as a provenance note. Do not overwrite the
 * PNGs. The manifests are `git archive d8a0e6c4` / `git archive b67b488a`
 * filtered to the shared product roots and committed, so the check never
 * depends on git history inside the capture container. Re-check an expanded
 * archive with:
 *
 *   node evidence/plan-632-minesweeper/provenance.mjs <archive-root> --lane before
 *   node evidence/plan-632-minesweeper/provenance.mjs <archive-root> --lane after
 *
 * Each form prints `{ "root": ..., "commit": ..., "productTreeSha256": ...,
 * "fileCount": ..., "files": ... }` and exits non-zero when the tree drifts
 * from the pinned manifest. Add `--manifest` to print exactly the committed
 * manifest (no `root` field), so an expanded archive can reproduce the
 * committed file byte for byte. Stdout is only the pinned manifest when the
 * exit code is 0; on drift it still prints the actual tree so callers can diff
 * it, but must not treat it as the committed manifest.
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

/** Baseline product commit the Before screenshots serve (`git archive d8a0e6c4`). */
export const BEFORE_PRODUCT_COMMIT =
  'd8a0e6c46b775bd5e00aa28a097760eaa9a6fc02';

/** Main-reachable product commit the After screenshots serve (`git archive b67b488a`). */
export const AFTER_PRODUCT_COMMIT =
  'b67b488a2584a2b71c41b7406a39c88adccf3bc5';

/**
 * Aggregate sha256 over `BEFORE_PRODUCT_TREE_FILES`: paths sorted, each file
 * contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const BEFORE_PRODUCT_TREE_SHA256 =
  'e9228c667147b3dc7338662debc1afbd76938823813acc17d536895684df45de';

/**
 * Aggregate sha256 over `AFTER_PRODUCT_TREE_FILES`: paths sorted, each file
 * contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const AFTER_PRODUCT_TREE_SHA256 =
  '3567dc6e3f14446216a0d2acf4707c8b8c458e51a68e5b054a1fe26709949941';

/** Number of product files recorded by `before-product-tree.json`. */
export const BEFORE_PRODUCT_TREE_FILE_COUNT = 99;

/** Number of product files recorded by `after-product-tree.json`. */
export const AFTER_PRODUCT_TREE_FILE_COUNT = 99;

/** Committed per-file manifest, usable inside the capture container without git. */
export const BEFORE_PRODUCT_TREE_MANIFEST_PATH = join(
  EVIDENCE_DIR,
  'before-product-tree.json',
);

/** Committed per-file manifest, usable inside the capture container without git. */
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
    'evidence/plan-632-minesweeper/before-product-tree.json',
  ),
);

export const AFTER_PRODUCT_TREE_FILES = Object.freeze(
  readPinnedProductTree(
    AFTER_PRODUCT_TREE_MANIFEST_PATH,
    AFTER_PRODUCT_COMMIT,
    AFTER_PRODUCT_TREE_SHA256,
    'evidence/plan-632-minesweeper/after-product-tree.json',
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
    label: `the pinned #632 ${name} product tree (${commit})`,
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
 *
 * `expected` defaults to `BEFORE_PRODUCT_TREE`; tests may pass a small fixture
 * manifest, but the capture path always relies on the default pin. The error
 * lists every added / removed / modified path and how to restore the recorded
 * tree, so callers can fix the archive instead of re-labelling a drifted build.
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
 *
 * `expected` defaults to `AFTER_PRODUCT_TREE`; tests may pass a small fixture
 * manifest, but the capture path always relies on the default pin. The error
 * lists every added / removed / modified path and how to restore the recorded
 * tree, so callers can fix the checkout instead of re-labelling a drifted
 * build.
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
 * The two checks always run even when the first drifts, so a capture aborted
 * by one bad archive still reports every drifted path from both lanes instead
 * of hiding the second failure. Optional `beforeActual` / `afterActual`
 * snapshot digests are reused so a caller that already hashed the trees does
 * not hash them again before building.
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
    laneName,
    lane,
    manifestOnly,
  };
}

/**
 * Run the provenance CLI and return its exit code.
 *
 * Always prints the actual snapshot first so a drifted archive can be diffed
 * field by field, then exits non-zero unless it matches the pinned lane. The
 * snapshot is computed once and reused for both output and verification, so a
 * second hash cannot describe a different tree and let drift exit 0.
 */
export function runProvenanceCli(argv, options = {}) {
  const name = options.name ?? 'evidence/plan-632-minesweeper/provenance.mjs';
  try {
    const { root, lane, manifestOnly } = parseCliArgs(argv);
    const treeOptions = pinnedTreeOptions(root, lane);
    const actual = computeProductTreeDigest(root, treeOptions);
    const payload = createProductTreeManifest(root, lane.commit, { actual });
    console.log(
      JSON.stringify(
        manifestOnly ? payload : { root, ...payload },
        null,
        2,
      ),
    );
    assertSharedProductTree(root, lane.tree, {
      ...treeOptions,
      actual,
    });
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
  process.exitCode = runProvenanceCli(process.argv.slice(2));
}
