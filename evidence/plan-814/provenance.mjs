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
 * This module pins one sha256 over the files that decide the built site (see
 * `PRODUCT_TREE_ROOTS` plus any `.env*` file Vite would read). `capture.mjs`
 * refuses to build a tree whose digest differs from the pinned value, and it
 * also requires `--after-commit` to be the pinned product commit, so the
 * recorded commit label cannot drift from the built product sources. Test
 * files are excluded because Vite never bundles them and the evidence commits
 * themselves edit `src/games/snake/snake-view.test.ts`.
 *
 * Usage:
 *
 *   node evidence/plan-814/provenance.mjs [root]
 *
 * prints `{ "root": ..., "productTreeSha256": ..., "fileCount": ... }`.
 */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Build inputs whose bytes decide the preview the screenshots capture. */
export const PRODUCT_TREE_ROOTS = Object.freeze([
  'index.html',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'public',
  'src',
]);

/** Unit / e2e test sources are not bundled by `vite build`. */
const EXCLUDED_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** OS / editor droppings that never enter the Vite build. */
const IGNORED_FILE_NAMES = new Set(['.DS_Store', 'Thumbs.db']);

/** Vite reads `.env`, `.env.local`, `.env.<mode>` … from the project root. */
const ENV_FILE = /^\.env(?:\.|$)/;

/** Task-start main `6b4bbe3e`, the defect version used by the Before lane. */
export const BASELINE_PRODUCT_COMMIT =
  '6b4bbe3e91d3a8bf935922653b0a5ff729a7126c';

/**
 * Product commit `ca38c3aa`, whose narrow-screen terminal CSS the After lane
 * captures. Evidence-only commits on top of it keep this commit and the digest
 * below unchanged.
 */
export const AFTER_PRODUCT_COMMIT =
  'ca38c3aae61dce26af5f6e23c83798723f81e3d9';

/**
 * Product-tree digests for the two lanes.
 *
 * Computed with `node evidence/plan-814/provenance.mjs <root>` from
 * `git archive 6b4bbe3e` and `git archive ca38c3aa` respectively. Re-capturing
 * against another product tree means updating the commit label and its digest
 * together.
 */
export const BASELINE_PRODUCT_TREE_SHA256 =
  '5f7078316e16dfcfd626e5d1001c1a3a7048100994e9305e1c8a2f57df7cc079';

export const AFTER_PRODUCT_TREE_SHA256 =
  'db68e73565f6e8dbf51c854796c1d013bffcf26aedea885088d20b7151cef8fa';

function collect(root, relativePath, files) {
  const absolute = join(root, relativePath);
  let stats;
  try {
    stats = lstatSync(absolute);
  } catch {
    throw new Error(
      `Product tree ${root} is missing "${relativePath}"; prepare the recorded ` +
        'commit before capturing.',
    );
  }
  if (stats.isSymbolicLink()) {
    throw new Error(
      `Product tree ${root} contains a symlink at "${relativePath}"; refusing ` +
        'to fingerprint it because one checkout could resolve elsewhere.',
    );
  }
  if (stats.isDirectory()) {
    for (const name of readdirSync(absolute).sort()) {
      if (IGNORED_FILE_NAMES.has(name)) {
        continue;
      }
      collect(root, `${relativePath}/${name}`, files);
    }
    return;
  }
  const posix = relativePath.split(sep).join('/');
  if (EXCLUDED_FILE.test(posix)) {
    return;
  }
  files.push(posix);
}

/** Root-level `.env*` files Vite loads into the build, if any exist. */
function rootEnvFiles(root) {
  return readdirSync(root)
    .filter((name) => ENV_FILE.test(name))
    .sort()
    .filter((name) => {
      const stats = lstatSync(join(root, name));
      return stats.isFile() && !stats.isSymbolicLink();
    });
}

/**
 * Deterministic sha256 over the product files of one checkout.
 *
 * Paths are sorted and hashed as `file\0<posix path>\0<file sha256>` so a
 * rename or an edit both change the digest. The digest never reads
 * `node_modules`, `dist`, `evidence` or `tests`.
 */
export function computeProductTreeDigest(root) {
  const files = [];
  for (const top of PRODUCT_TREE_ROOTS) {
    collect(root, top, files);
  }
  for (const envFile of rootEnvFiles(root)) {
    files.push(envFile);
  }
  files.sort();
  const digest = createHash('sha256');
  for (const file of files) {
    digest.update(`file\0${file}\0`);
    digest.update(
      createHash('sha256').update(readFileSync(join(root, file))).digest(),
    );
  }
  return { sha256: digest.digest('hex'), files };
}

/** Fail unless `root` is exactly the product tree the pinned digest records. */
export function assertProductTree(root, expected, label) {
  const { sha256, files } = computeProductTreeDigest(root);
  if (sha256 !== expected) {
    throw new Error(
      `${label} product tree ${root} does not match the pinned evidence tree: ` +
        `got ${sha256}, expected ${expected} (${files.length} product files). ` +
        'Archive / check out the recorded commit, or re-capture and update the ' +
        'pinned digest in evidence/plan-814/provenance.mjs.',
    );
  }
  return sha256;
}

/**
 * Validate the `--after-commit` flag against the pinned product commit.
 *
 * The tree digest proves which sources were built; this equality check proves
 * the label written into the report names that same product commit, so a valid
 * looking 40-hex sha cannot be recorded against a different tree.
 */
export function assertRecordedAfterCommit(value) {
  if (value === null) {
    throw new Error(
      'Pass --after-commit <40-char product commit>; the pinned product-tree ' +
        'digest checks that this checkout matches it.',
    );
  }
  if (!/^[0-9a-f]{40}$/.test(value)) {
    throw new Error(
      `--after-commit must be a full 40-character lowercase sha, got ${JSON.stringify(value)}`,
    );
  }
  if (value !== AFTER_PRODUCT_COMMIT) {
    throw new Error(
      `--after-commit ${value} does not match the recorded product commit ` +
        `${AFTER_PRODUCT_COMMIT}; update the pinned commit and digest together ` +
        'before re-capturing.',
    );
  }
  return value;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  try {
    const root = resolve(process.argv[2] ?? process.cwd());
    const { sha256, files } = computeProductTreeDigest(root);
    console.log(
      JSON.stringify({ root, productTreeSha256: sha256, fileCount: files.length }),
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
