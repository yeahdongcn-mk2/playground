#!/usr/bin/env node
/**
 * Product-tree provenance for the frozen #751 challenge evidence.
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
 * pins #751's Before / After product commits and the After tree manifest.
 * `capture-challenge.mjs` calls `assertProductTree` / `assertBeforeProductTree`
 * before any Vite build, so a drifted checkout is refused instead of being
 * captured under an old commit label, and `assertRecordedAfterCommit` requires
 * `--after-commit` to equal the pinned After product commit.
 *
 * The lane is frozen: the settlement overlay renders the current wall clock
 * (`timeLabel`) and the live round duration into the PNG, so a re-run cannot
 * reproduce the committed bytes. The four PNGs are historical evidence for
 * `ac968989`; do not overwrite them. `after-product-tree.json` is
 * `git archive ac968989` filtered to the shared product roots, committed so the
 * check never depends on git history. Re-check an expanded archive with:
 *
 *   node evidence/plan-751/provenance.mjs <archive-root>
 *   node evidence/plan-751/provenance.mjs <before-archive-root> --before
 *
 * The default form prints the actual After manifest and exits non-zero when the
 * tree drifts from the pinned manifest. Add `--manifest` to print exactly
 * `after-product-tree.json` (no `root` field), so an expanded
 * `git archive ac968989` can reproduce the committed manifest. `--before`
 * prints the Before digest and checks it against the pinned Before digest. On
 * drift the actual tree is still printed so callers can diff it, but the exit
 * code is non-zero and stdout must not be treated as a committed manifest.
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

/** Baseline commit the Before screenshots serve (`git archive 24f89c1d`). */
export const BEFORE_PRODUCT_COMMIT =
  '24f89c1d2dbf822ccd481751f7bef0488155bcc7';

/** Product commit the After screenshots serve (`git archive ac968989`). */
export const AFTER_PRODUCT_COMMIT =
  'ac96898934494a9e62acb03e1db9bff2db954fd8';

/**
 * Before product-tree digest over `git archive 24f89c1d`, computed from the
 * committed tree with this module's walker. There is no per-file manifest for
 * the frozen Before lane; the digest still rejects a different baseline tree.
 */
export const BEFORE_PRODUCT_TREE_SHA256 =
  'b80f65aa1ccc21ddf29c6b455f442b4e170ac5541d9c060447cf59a1b2318117';

/**
 * Aggregate sha256 over `AFTER_PRODUCT_TREE_FILES`: paths sorted, each file
 * contributing `file\0<path>\0<per-file sha256 bytes>`.
 */
export const AFTER_PRODUCT_TREE_SHA256 =
  'a27265d1fb92e14408660833f8bb13dba7ddc9c9471ce6289c34baf9ca81bcf8';

/** Committed per-file manifest, usable inside the capture container without git. */
export const AFTER_PRODUCT_TREE_MANIFEST_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  'after-product-tree.json',
);

/**
 * Per-file sha256 of the pinned After product tree, keyed by POSIX path.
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
    label: 'evidence/plan-751/after-product-tree.json',
  }).files;
}

export const AFTER_PRODUCT_TREE_FILES = Object.freeze(readPinnedProductTree());

/** The pinned After manifest and its aggregate digest as one value. */
export const AFTER_PRODUCT_TREE = Object.freeze({
  sha256: AFTER_PRODUCT_TREE_SHA256,
  files: AFTER_PRODUCT_TREE_FILES,
});

/** Drift and restore wording shared by the capture guard and the CLI. */
function pinnedAfterTreeOptions(root) {
  return {
    commit: AFTER_PRODUCT_COMMIT,
    label: `the pinned #751 After product tree (${AFTER_PRODUCT_COMMIT})`,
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

function pinnedBeforeTreeOptions(root) {
  return {
    commit: BEFORE_PRODUCT_COMMIT,
    label: `the pinned #751 Before product tree (${BEFORE_PRODUCT_COMMIT})`,
    recovery:
      `Check out \`git archive ${BEFORE_PRODUCT_COMMIT.slice(0, 8)}\` or ` +
      'update the pinned baseline commit and digest together before ' +
      're-capturing.',
    ...(root === undefined
      ? {}
      : {
          prepareCommand:
            `git archive ${BEFORE_PRODUCT_COMMIT.slice(0, 8)} | tar -x -C ` +
            root,
        }),
  };
}

/**
 * Fail before building unless `root` is exactly the pinned After product tree.
 *
 * `expected` defaults to `AFTER_PRODUCT_TREE`; tests may pass a small fixture
 * manifest, but the capture path always relies on the default pin. The error
 * lists every added / removed / modified path and how to restore the recorded
 * tree, so callers can fix the checkout instead of re-labelling a drifted
 * build. `options.actual` reuses a digest the caller already computed.
 */
export function assertProductTree(root, expected = AFTER_PRODUCT_TREE, options = {}) {
  return assertSharedProductTree(root, expected, {
    ...pinnedAfterTreeOptions(root),
    ...options,
  });
}

/**
 * Fail before building unless `root` is exactly the pinned Before product tree.
 *
 * Only the aggregate digest is pinned for the frozen Before lane, so the error
 * reports the expected / actual digests rather than a per-file diff.
 */
export function assertBeforeProductTree(root, options = {}) {
  return assertSharedProductTree(root, BEFORE_PRODUCT_TREE_SHA256, {
    ...pinnedBeforeTreeOptions(root),
    ...options,
  });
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

/** Parse the CLI's one positional root plus `--manifest` / `--before`. */
function parseCliArgs(argv) {
  let manifest = false;
  let before = false;
  const positional = [];
  for (const argument of argv) {
    if (argument === '--manifest') {
      manifest = true;
    } else if (argument === '--before') {
      before = true;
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
  if (manifest && before) {
    throw new Error('--manifest only applies to the pinned After manifest.');
  }
  return {
    root: resolve(positional[0] ?? process.cwd()),
    manifest,
    before,
  };
}

/**
 * Run the provenance CLI and return its exit code.
 *
 * Always prints the actual snapshot first so a drifted checkout can be diffed
 * field by field, then exits non-zero unless it matches the pinned lane. The
 * snapshot is computed once and reused for both output and verification, so a
 * second hash cannot describe a different tree and let drift exit 0.
 */
export function runProvenanceCli(argv, options = {}) {
  const name = options.name ?? 'evidence/plan-751/provenance.mjs';
  try {
    const parsed = parseCliArgs(argv);
    if (parsed.before) {
      const actual = computeProductTreeDigest(
        parsed.root,
        pinnedBeforeTreeOptions(parsed.root),
      );
      console.log(
        JSON.stringify(
          {
            root: parsed.root,
            commit: BEFORE_PRODUCT_COMMIT,
            productTreeSha256: actual.sha256,
            fileCount: Object.keys(actual.files).length,
          },
          null,
          2,
        ),
      );
      assertBeforeProductTree(parsed.root, { actual });
      return 0;
    }
    const actual = computeProductTreeDigest(
      parsed.root,
      pinnedAfterTreeOptions(parsed.root),
    );
    const payload = createProductTreeManifest(parsed.root, AFTER_PRODUCT_COMMIT, {
      actual,
    });
    console.log(
      JSON.stringify(parsed.manifest ? payload : { root: parsed.root, ...payload }, null, 2),
    );
    assertProductTree(parsed.root, AFTER_PRODUCT_TREE, { actual });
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
