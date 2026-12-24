/**
 * Pure pinned-archive contract for the Issue #1472 t1 Before / After evidence.
 *
 * The 2048 terminal-overlay evidence line builds two fixed `git archive` trees
 * (`df15daf3` Before, `e725bb76` After; product tree matches the historical
 * PR branch commit `955d01c7`) and must reject any extracted tree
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
import { join } from 'node:path';
import { parseCommitFlagValue } from './capture-flags.mjs';

/** Raised when a plan-1472 evidence value violates the pinned archive contract. */
export class Plan1472EvidenceError extends Error {
  constructor(message) {
    super(message);
    this.name = 'Plan1472EvidenceError';
  }
}

/** Pinned Before baseline commit (`main` before PR #1471). */
export const BASELINE_COMMIT = 'df15daf31bccac31b871c3d913b68b01f1eba09e';
/**
 * Pinned After archive commit (main squash merge of PR #1471; same product tree
 * as `955d01c7`).
 */
export const AFTER_COMMIT = 'e725bb76efd10dadc15c75a110097160832a0229';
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
 *
 * @param {'before' | 'after'} phase
 * @returns {{ commit: string, root: string, productTreeSha256: string, fileCount: number }}
 */
export function archivePinForPhase(phase) {
  if (phase !== 'before' && phase !== 'after') {
    throw new Plan1472EvidenceError(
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
 *
 * @param {'before' | 'after'} phase
 * @param {unknown} digest
 * @param {{ root?: string }} [options]
 * @returns {{ commit: string, root: string, productTreeSha256: string, fileCount: number }}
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
    throw new Plan1472EvidenceError(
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

function archivePreparationCommand(phase, displayRoot) {
  const pin = archivePinForPhase(phase);
  return (
    `mkdir -p ${displayRoot} && git archive ${pin.commit.slice(0, 8)} | ` +
    `tar -x -C ${displayRoot}`
  );
}

/**
 * Prepare and validate one fixed archive tree before it is built.
 *
 * `exists` and `computeDigest` are injected so the guard suite can exercise
 * the production flow (missing tree, drifted digest, valid tree) for both
 * phases without touching the checkout or launching Vite. The returned value
 * is the pinned provenance record; the preparation hint always names the
 * phase's fixed archive commit.
 *
 * @param {{
 *   phase: 'before' | 'after',
 *   root: string,
 *   displayRoot: (root: string) => string,
 *   exists: (path: string) => boolean,
 *   computeDigest: (root: string, options: { prepareCommand: string }) => unknown,
 * }} options
 * @returns {{ commit: string, root: string, productTreeSha256: string, fileCount: number }}
 */
export function preparePinnedArchiveTree({
  phase,
  root,
  displayRoot,
  exists,
  computeDigest,
}) {
  const shownRoot = displayRoot(root);
  const prepare = archivePreparationCommand(phase, shownRoot);
  if (!exists(join(root, 'package.json'))) {
    throw new Plan1472EvidenceError(
      `Missing ${phase} product tree at ${shownRoot}. ` +
        `Prepare it on the host with:\n  ${prepare}`,
    );
  }
  const digest = computeDigest(root, { prepareCommand: prepare });
  return assertPinnedArchiveTree(phase, digest, { root: shownRoot });
}

/**
 * Parse `--after-commit` and require it to equal the pinned After archive
 * commit, returning that fixed commit.
 *
 * The flag stays required so the README recapture command is unchanged; a
 * different commit fails before any tree is built instead of being reported as
 * the pinned After archive.
 *
 * @param {readonly string[]} argv
 * @returns {string}
 */
export function resolveAfterCommitFlag(argv) {
  let value;
  try {
    value = parseCommitFlagValue(argv, AFTER_COMMIT_FLAG);
  } catch (error) {
    throw new Plan1472EvidenceError(
      error instanceof Error ? error.message : String(error),
    );
  }
  if (value === null) {
    throw new Plan1472EvidenceError(
      `Pass ${AFTER_COMMIT_FLAG} ${AFTER_COMMIT} naming the pinned After ` +
        `archive commit (${AFTER_COMMIT.slice(0, 8)}).`,
    );
  }
  if (value !== AFTER_COMMIT) {
    throw new Plan1472EvidenceError(
      `${AFTER_COMMIT_FLAG} ${value} does not match the pinned After archive ` +
        `commit ${AFTER_COMMIT}; the After tree is pinned to git archive ` +
        `${AFTER_COMMIT.slice(0, 8)}. Pass ${AFTER_COMMIT} or update the pinned ` +
        'commit and digest together before re-capturing.',
    );
  }
  return AFTER_COMMIT;
}
