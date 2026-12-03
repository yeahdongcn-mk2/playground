#!/usr/bin/env node
/**
 * Reclaim root-owned build artifacts under the generated-worktree root (Issue #520).
 *
 * A container step that ran as root left `dist/`, `test-results/` and
 * `node_modules/.vite/` owned by uid 0 on the host. The host user cannot remove
 * those files, so the disk only grows even after a worktree is cleaned up.
 *
 * This script changes ownership only: it never deletes or rewrites a file.
 *
 * 1. On the host it runs `find <root> -user 0` and reports the count.
 * 2. With `--dry-run` it stops there.
 * 3. Otherwise it starts the pinned Playwright image once, as root
 *    (`--user 0:0`, via `buildContainerArgs` from the container-run contract),
 *    mounts `<root>` at `/work`, and inside the container runs
 *    `find /work -user 0` piped to `chown -R <caller uid>:<caller gid>`.
 *    Only the paths `find` reports are chowned (with their contents when a
 *    directory is matched); the whole work root is never chowned
 *    indiscriminately.
 * 4. It re-counts on the host afterwards and exits non-zero when anything is
 *    still owned by root.
 *
 * Safety: the root must be an absolute path that exists, is not a symbolic
 * link, is not the filesystem root, is not directly under it, is not the home
 * directory or an ancestor of it, is not the repository checkout itself, and
 * contains at least one generated worktree directory whose basename matches
 * `^[a-z0-9-]+-[0-9a-f]{12}$`.
 */

import { spawnSync as defaultSpawnSync } from 'node:child_process';
import {
  existsSync as defaultExistsSync,
  lstatSync as defaultLstatSync,
  readdirSync as defaultReaddirSync,
  realpathSync as defaultRealpathSync,
  statSync as defaultStatSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { CAPTURE_REPO_ROOT } from './lib/capture-env.mjs';
import { CONTAINER_WORKDIR, buildContainerArgs } from './lib/container-run.mjs';
import { GENERATED_WORKTREE_PATTERN } from './lib/worktree-deps.mjs';

/** Path segments appended to `$HOME` for the default `--root`. */
export const DEFAULT_WORK_ROOT_SEGMENTS = Object.freeze(['dsh-3090', 'work']);

/** Invalid arguments or a refused root: the caller exits with code 2. */
export class ReclaimRootError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ReclaimRootError';
  }
}

/** A host `find` or `docker` step failed: the caller exits with code 1. */
export class ReclaimToolError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ReclaimToolError';
  }
}

function describeError(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** The home directory used for defaults and refusal checks. */
export function reclaimHome(env = process.env) {
  if (typeof env.HOME === 'string' && env.HOME.trim() !== '') return resolve(env.HOME);
  return homedir();
}

/** Default `--root`: `$HOME/dsh-3090/work`. */
export function defaultReclaimRoot(env = process.env) {
  return join(reclaimHome(env), ...DEFAULT_WORK_ROOT_SEGMENTS);
}

/**
 * Parse the CLI argv.
 *
 * Returns `{ root, dryRun }`. `--root <path>` (or `--root=<path>`) overrides
 * the default; `--dry-run` only reports the current count.
 */
export function parseReclaimArgs(argv = [], { env = process.env } = {}) {
  let root = defaultReclaimRoot(env);
  let dryRun = false;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--dry-run') {
      dryRun = true;
    } else if (argument === '--root') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('-')) {
        throw new ReclaimRootError('--root needs an absolute path.');
      }
      root = value;
      index += 1;
    } else if (argument !== undefined && argument.startsWith('--root=')) {
      root = argument.slice('--root='.length);
    } else {
      throw new ReclaimRootError(
        `Unknown argument "${String(argument)}". ` +
          'Usage: reclaim-root-owned.mjs [--root <absolute path>] [--dry-run]',
      );
    }
  }

  return { root, dryRun };
}

/** True when `parent` is `child` itself or one of its ancestors. */
function isAncestorOrSame(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function isDirectory(stat, path) {
  try {
    return stat(path).isDirectory();
  } catch {
    return false;
  }
}

/** Resolve a path to its real path, falling back to the lexical path. */
function canonicalPath(realpath, path) {
  try {
    return realpath(path);
  } catch {
    return resolve(path);
  }
}

/**
 * Refuse anything but a narrow, real generated-worktree root.
 *
 * Rejects a non-absolute / missing path, the filesystem root, a directory
 * directly under it, the home directory or an ancestor of it, the repository
 * checkout itself, a symbolic-link root, and a directory without at least one
 * generated-worktree child. The wide-root checks run on the canonical paths as
 * well, so a link cannot stand in for a refused directory. Returns the
 * resolved root.
 */
export function assertReclaimableRoot({
  root,
  home = reclaimHome(),
  repoRoot = CAPTURE_REPO_ROOT,
  exists = defaultExistsSync,
  readdir = defaultReaddirSync,
  stat = defaultStatSync,
  lstat = defaultLstatSync,
  realpath = defaultRealpathSync,
} = {}) {
  if (typeof root !== 'string' || root.trim() === '') {
    throw new ReclaimRootError('The reclaim root must be a non-empty path.');
  }
  if (!isAbsolute(root)) {
    throw new ReclaimRootError(`The reclaim root must be absolute, received "${root}".`);
  }

  const resolvedRoot = resolve(root);
  const depth = resolvedRoot.split(sep).filter((segment) => segment !== '').length;
  if (depth === 0) {
    throw new ReclaimRootError(
      `Refusing to reclaim "${resolvedRoot}": it is the filesystem root.`,
    );
  }
  if (depth === 1) {
    throw new ReclaimRootError(
      `Refusing to reclaim "${resolvedRoot}": it is directly under the ` +
        'filesystem root, which is too broad.',
    );
  }

  const wideRoots = [
    ['filesystem root', '/'],
    ['home directory', home],
  ];
  for (const [name, wideRoot] of wideRoots) {
    const resolvedWideRoot = resolve(wideRoot);
    if (isAncestorOrSame(resolvedRoot, resolvedWideRoot)) {
      throw new ReclaimRootError(
        `Refusing to reclaim "${resolvedRoot}": ${name} "${resolvedWideRoot}" ` +
          'is the same directory or below it. Pass the generated-worktree root.',
      );
    }
  }

  // A generated worktree root contains the repository checkout (the worktree
  // this script runs from), so only the checkout itself is refused here; an
  // ancestor of it is the normal work root.
  const resolvedRepoRoot = resolve(repoRoot);
  if (resolvedRoot === resolvedRepoRoot) {
    throw new ReclaimRootError(
      `Refusing to reclaim "${resolvedRoot}": it is the repository root. ` +
        'Pass the generated-worktree root.',
    );
  }

  if (!exists(resolvedRoot)) {
    throw new ReclaimRootError(`The reclaim root "${resolvedRoot}" does not exist.`);
  }
  if (!isDirectory(stat, resolvedRoot)) {
    throw new ReclaimRootError(`The reclaim root "${resolvedRoot}" is not a directory.`);
  }

  // `exists` / `stat` / `readdir` follow symlinks while the lexical checks
  // above do not. Refuse a symlinked root and repeat the wide-root checks on
  // the canonical paths so a link cannot reach the home directory or checkout.
  let rootLink;
  try {
    rootLink = lstat(resolvedRoot);
  } catch (error) {
    throw new ReclaimRootError(
      `Cannot inspect the reclaim root "${resolvedRoot}": ${describeError(error)}`,
    );
  }
  if (rootLink.isSymbolicLink()) {
    throw new ReclaimRootError(
      `Refusing to reclaim "${resolvedRoot}": it is a symbolic link. ` +
        'Pass the real generated-worktree root.',
    );
  }

  const canonicalRoot = canonicalPath(realpath, resolvedRoot);
  const canonicalHome = canonicalPath(realpath, home);
  if (isAncestorOrSame(canonicalRoot, canonicalHome)) {
    throw new ReclaimRootError(
      `Refusing to reclaim "${resolvedRoot}": its real path "${canonicalRoot}" ` +
        `is the home directory "${canonicalHome}" or an ancestor of it.`,
    );
  }
  const canonicalRepoRoot = canonicalPath(realpath, repoRoot);
  if (canonicalRoot === canonicalRepoRoot) {
    throw new ReclaimRootError(
      `Refusing to reclaim "${resolvedRoot}": its real path is the repository root.`,
    );
  }

  let entries;
  try {
    entries = readdir(resolvedRoot);
  } catch (error) {
    throw new ReclaimRootError(
      `Cannot read the reclaim root "${resolvedRoot}": ${describeError(error)}`,
    );
  }

  const hasGeneratedWorktree = entries.some(
    (name) =>
      GENERATED_WORKTREE_PATTERN.test(name) &&
      isDirectory(stat, join(resolvedRoot, name)),
  );
  if (!hasGeneratedWorktree) {
    throw new ReclaimRootError(
      `Refusing to reclaim "${resolvedRoot}": it has no generated worktree ` +
        '(basename matching ^[a-z0-9-]+-[0-9a-f]{12}$) directly below it.',
    );
  }

  return resolvedRoot;
}

/**
 * List the paths under `root` owned by uid 0 on the host.
 *
 * `-print0` keeps paths with spaces or newlines intact. GNU `find` exits 1
 * when it cannot read part of the tree; any other non-zero status is a real
 * failure. The stdout that was produced is still returned.
 */
export function listRootOwned(root, { spawnSync = defaultSpawnSync } = {}) {
  if (typeof root !== 'string' || root.trim() === '') {
    throw new ReclaimRootError('listRootOwned needs a non-empty root path.');
  }

  const result = spawnSync('find', [root, '-user', '0', '-print0'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    throw new ReclaimToolError(`find failed: ${describeError(result.error)}`);
  }
  if (typeof result.status !== 'number' || result.status > 1) {
    throw new ReclaimToolError(
      `find "${root} -user 0" exited with status ${String(result.status)}.`,
    );
  }

  return String(result.stdout ?? '')
    .split('\0')
    .filter((line) => line !== '');
}

function assertOwnershipIdentity(name, value) {
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError(
      `${name} must be a non-negative integer, received ${String(value)}.`,
    );
  }
}

/** The caller identity whose ownership the artifacts should get. */
function callerIdentity(uid, gid) {
  const resolvedUid = uid ?? (typeof process.getuid === 'function' ? process.getuid() : undefined);
  const resolvedGid = gid ?? (typeof process.getgid === 'function' ? process.getgid() : undefined);
  assertOwnershipIdentity('uid', resolvedUid);
  assertOwnershipIdentity('gid', resolvedGid);
  return { uid: resolvedUid, gid: resolvedGid };
}

/**
 * The command argv the one-shot root container runs.
 *
 * `find /work -user 0` produces the only paths that are chowned (a matched
 * directory brings its contents with `-R`). `-r` keeps `xargs` from running
 * when nothing matched, and `|| true` tolerates a path that vanishes between
 * `find` and `chown`; the host re-count is the real gate.
 */
export function buildReclaimCommand({ uid, gid } = {}) {
  assertOwnershipIdentity('uid', uid);
  assertOwnershipIdentity('gid', gid);

  const ownership = `${uid}:${gid}`;
  const script = [
    'set -eu',
    `find ${CONTAINER_WORKDIR} -user 0 -print0 | xargs -0 -r chown -R -- '${ownership}' || true`,
  ].join('\n');

  return ['sh', '-c', script];
}

/** Run the generated docker argv; a non-zero docker exit is a tool failure. */
export function runDockerContainer(args, { spawnSync = defaultSpawnSync } = {}) {
  const result = spawnSync('docker', args, { stdio: 'inherit' });
  if (result.error) {
    throw new ReclaimToolError(`docker failed to start: ${describeError(result.error)}`);
  }
  if (result.status !== 0) {
    throw new ReclaimToolError(
      `docker exited with status ${String(result.status)} while reclaiming ownership.`,
    );
  }
}

/**
 * Reclaim root-owned artifacts under a generated-worktree root.
 *
 * Changes ownership only; no file is deleted or rewritten. Only the paths the
 * container's `find` matches are chowned, with their contents when a directory
 * is matched. Returns the observed counts and the exit code the CLI should use:
 *
 * - `0`: dry run, or no root-owned path remains after the chown,
 * - `1`: root-owned paths remain after the chown.
 *
 * Invalid roots throw `ReclaimRootError`; a failed `find` / `docker` throws
 * `ReclaimToolError`.
 */
export function reclaimRootOwned({
  root,
  dryRun = false,
  uid,
  gid,
  home = reclaimHome(),
  repoRoot = CAPTURE_REPO_ROOT,
  findOwnedPaths,
  runContainer,
  logger = console,
} = {}) {
  const resolvedRoot = assertReclaimableRoot({ root, home, repoRoot });
  const findPaths = findOwnedPaths ?? ((target) => listRootOwned(target));
  const startContainer = runContainer ?? ((args) => runDockerContainer(args));

  const before = findPaths(resolvedRoot);
  logger.log?.(`reclaim: root = ${resolvedRoot}`);
  logger.log?.(`reclaim: before: ${before.length} root-owned paths`);

  if (dryRun) {
    logger.log?.('reclaim: dry-run, no ownership changed and no file deleted');
    return {
      root: resolvedRoot,
      dryRun,
      before,
      after: before,
      exitCode: 0,
      command: null,
    };
  }

  if (before.length === 0) {
    logger.log?.('reclaim: nothing to reclaim');
    return {
      root: resolvedRoot,
      dryRun,
      before,
      after: before,
      exitCode: 0,
      command: null,
    };
  }

  const identity = callerIdentity(uid, gid);
  const command = buildReclaimCommand(identity);
  const args = buildContainerArgs({
    repoRoot: resolvedRoot,
    command,
    uid: 0,
    gid: 0,
  });
  logger.log?.(
    `reclaim: chown -R ${identity.uid}:${identity.gid} for root-owned paths in a root container`,
  );
  startContainer(args);

  const after = findPaths(resolvedRoot);
  logger.log?.(`reclaim: after: ${after.length} root-owned paths`);
  if (after.length > 0) {
    logger.error?.(
      `reclaim: ${after.length} root-owned paths remain under ${resolvedRoot}.`,
    );
    return {
      root: resolvedRoot,
      dryRun,
      before,
      after,
      exitCode: 1,
      command: args,
    };
  }

  logger.log?.('reclaim: done, ownership changed');
  return {
    root: resolvedRoot,
    dryRun,
    before,
    after,
    exitCode: 0,
    command: args,
  };
}

/**
 * CLI entry point.
 *
 * Returns the process exit code: 0 success, 1 tool failure or residual
 * root-owned paths, 2 invalid arguments or a refused root.
 */
export function main(argv = process.argv.slice(2), dependencies = {}) {
  const {
    env = process.env,
    uid,
    gid,
    home = reclaimHome(env),
    repoRoot = CAPTURE_REPO_ROOT,
    findOwnedPaths,
    runContainer,
    logger = console,
  } = dependencies;

  try {
    const { root, dryRun } = parseReclaimArgs(argv, { env });
    const result = reclaimRootOwned({
      root,
      dryRun,
      uid,
      gid,
      home,
      repoRoot,
      findOwnedPaths,
      runContainer,
      logger,
    });
    return result.exitCode;
  } catch (error) {
    logger.error?.(`reclaim-root-owned: ${describeError(error)}`);
    if (error instanceof ReclaimRootError) return 2;
    return 1;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  process.exitCode = main();
}
