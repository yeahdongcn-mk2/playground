/**
 * Pure pinned-archive contract for the Issue #1472 t1 Before / After evidence.
 *
 * The 2048 terminal-overlay evidence line builds two fixed `git archive` trees
 * (`df15daf3` Before, `955d01c7` After) and must reject any extracted tree
 * whose product-tree sha256 or file count differs from its pin. The capture
 * script delegates both phases to {@link assertPinnedArchiveTree}, so the guard
 * suite can exercise the real validation (matching and mismatching trees for
 * both phases) instead of only pattern-matching capture script source.
 *
 * `--after-commit` stays accepted for README compatibility, but it must name
 * the pinned After archive commit: the expected digest and file count belong
 * to that fixed archive, so any other commit would produce a misleading error
 * or a provenance record that contradicts the pinned tree.
 */
import { parseCommitFlagValue } from './capture-flags.mjs';

/** Pinned Before baseline commit (`main` before PR #1471). */
export const BASELINE_COMMIT = 'df15daf31bccac31b871c3d913b68b01f1eba09e';
/** Pinned After archive commit (rebased PR #1471 product tree). */
export const AFTER_COMMIT = '955d01c70a7ad571dc8bcbd1e6a35bc2cd5743c6';
/** Product-tree digest of the Before baseline. */
export const BEFORE_PRODUCT_TREE_SHA256 =
  'f50d23fb958e3ea1389fb82d5709df407368b1b4bc1fd88e2517b447c6022d5e';
/** Product-tree file count of the Before baseline. */
export const BEFORE_PRODUCT_FILE_COUNT = 161;
/** Product-tree digest of the pinned After archive. */
export const AFTER_PRODUCT_TREE_SHA256 =
  '3bcc212d9f06c08c36e17e7d139239ffa067b971817314aea41e5fea8794d411';
/** Product-tree file count of the pinned After archive. */
export const AFTER_PRODUCT_FILE_COUNT = 161;

/** Option name the capture script accepts for the pinned After archive. */
export const AFTER_COMMIT_FLAG = '--after-commit';

/** Before and After archive pins, in evidence order. */
export const ARCHIVE_PHASES = Object.freeze(['before', 'after']);

const ARCHIVE_PINS = Object.freeze({
  before: Object.freeze({
    commit: BASELINE_COMMIT,
    root: '.plan/plan-1472-t1-before',
    productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
    fileCount: BEFORE_PRODUCT_FILE_COUNT,
  }),
  after: Object.freeze({
    commit: AFTER_COMMIT,
    root: '.plan/plan-1472-t1-after',
    productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
    fileCount: AFTER_PRODUCT_FILE_COUNT,
  }),
});

/**
 * Return the pinned commit, archive root, digest and file count for one phase.
 */
export function archivePinForPhase(phase) {
  if (phase !== 'before' && phase !== 'after') {
    throw new Error(
      `Unknown archive phase ${JSON.stringify(phase)}; expected "before" or "after".`,
    );
  }
  return ARCHIVE_PINS[phase];
}

/**
 * Validate one prepared archive tree against its phase pin and return the
 * provenance record written to `capture-report.json`.
 *
 * Both a wrong aggregate sha256 and a wrong file count fail, for either phase;
 * the error always names the phase's fixed archive commit so the operator
 * re-extracts the pinned tree rather than relabelling a drifted checkout.
 */
export function assertPinnedArchiveTree(phase, digest, options = {}) {
  const pin = archivePinForPhase(phase);
  const root = options.root ?? pin.root;
  const fileCount =
    digest !== null &&
    typeof digest === 'object' &&
    digest.files !== null &&
    typeof digest.files === 'object'
      ? Object.keys(digest.files).length
      : 0;
  const actualSha256 =
    digest !== null && typeof digest === 'object' && 'sha256' in digest
      ? String(digest.sha256)
      : 'missing';
  if (actualSha256 !== pin.productTreeSha256 || fileCount !== pin.fileCount) {
    throw new Error(
      `${phase}: product tree at ${root} has sha256 ${actualSha256} ` +
        `(${String(fileCount)} files), expected the pinned ${pin.commit.slice(0, 8)} ` +
        `tree ${pin.productTreeSha256} (${String(pin.fileCount)} files). ` +
        `Re-extract git archive ${pin.commit.slice(0, 8)}.`,
    );
  }
  return {
    commit: pin.commit,
    root,
    productTreeSha256: actualSha256,
    fileCount,
  };
}

/**
 * Parse `--after-commit` and require it to equal the pinned After archive
 * commit, returning that fixed commit.
 *
 * The flag stays required so the README recapture command is unchanged; a
 * different commit fails before any tree is built instead of being reported as
 * the pinned After archive.
 */
export function resolveAfterCommitFlag(argv) {
  const value = parseCommitFlagValue(argv, AFTER_COMMIT_FLAG);
  if (value === null) {
    throw new Error(
      `Pass ${AFTER_COMMIT_FLAG} ${AFTER_COMMIT} naming the pinned After ` +
        `archive commit (${AFTER_COMMIT.slice(0, 8)}).`,
    );
  }
  if (value !== AFTER_COMMIT) {
    throw new Error(
      `${AFTER_COMMIT_FLAG} ${value} does not match the pinned After archive ` +
        `commit ${AFTER_COMMIT}; the After tree is pinned to git archive ` +
        `${AFTER_COMMIT.slice(0, 8)}. Update the pinned commit and digest ` +
        'together before re-capturing.',
    );
  }
  return AFTER_COMMIT;
}
