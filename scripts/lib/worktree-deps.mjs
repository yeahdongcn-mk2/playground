/**
 * Shared dependency plan for generated worktrees (Issue #520).
 *
 * A generated worktree shares one `node_modules` per `package-lock.json` hash
 * instead of keeping its own copy. The cache lives outside every worktree:
 *
 *   <workRoot>/.node_modules-cache/<lockHash>/node_modules
 *
 * The worktree and the cache are joined in one of two shapes:
 *
 * - legacy symlink layout: `<worktree>/node_modules` is a symlink to the cache
 *   directory;
 * - hard-link tree layout: `scripts/worktree-deps.mjs` recursively hard-links
 *   the cache's `node_modules` into a real directory (`linkSync` for files,
 *   `mkdirSync` for directories, symlinks rebuilt) and records the lock hash
 *   that built it in `node_modules/.worktree-deps.json`.
 *
 * `worktreeDepsPlan` only judges an empty slot or the legacy symlink layout. A
 * real `node_modules` directory, including a marker hard-link tree, is always
 * refused: recognising the worktree marker and the cache-ready marker belongs
 * to the CLI layer that owns those files.
 *
 * `worktreeDepsPlan` is the pure decision function: it only looks at the file
 * system through injected probes and returns what the install / link step
 * should do next. It does not create, remove or install anything.
 *
 * Only a real generated worktree is accepted: its directory name ends in a
 * 12-character hex id and its `.git` is a worktree pointer file, not a full
 * repository directory. A normal clone or a hand-made directory is refused so
 * its own `node_modules` can never be replaced or orphaned.
 */

import {
  existsSync as defaultExistsSync,
  lstatSync as defaultLstatSync,
  readlinkSync as defaultReadlinkSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** Directory under `workRoot` holding the shared dependency caches. */
export const WORKTREE_CACHE_DIRECTORY = '.node_modules-cache';

/**
 * Generated worktree directory names: a readable task slug plus a 12-character
 * hex id, for example `plan-520-implement-0-485cfe324171`.
 */
export const GENERATED_WORKTREE_PATTERN = /^[a-z0-9-]+-[0-9a-f]{12}$/;

/** True when `child` is `parent` itself or lives below it. */
function isInside(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function refuse(cacheDir, nodeModulesPath, reason) {
  return { action: 'refuse', cacheDir, nodeModulesPath, reason };
}

/**
 * Classify the per-hash cache path.
 *
 * `existsSync` is false both for a missing path and for a dangling symlink, so
 * an unusable cache is never treated as installed. `lstatSync` avoids
 * following a cache symlink: only a real directory is a usable cache.
 */
function inspectCacheDirectory(cacheDir, existsSyncProbe, lstatSyncProbe) {
  if (!existsSyncProbe(cacheDir)) {
    return { state: 'missing' };
  }
  let cacheStat;
  try {
    cacheStat = lstatSyncProbe(cacheDir);
  } catch {
    return { state: 'unreadable' };
  }
  return { state: cacheStat.isDirectory() ? 'directory' : 'not-directory' };
}

function assertAbsoluteish(name, value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`worktreeDepsPlan needs a non-empty ${name} path.`);
  }
}

/**
 * Decide how one generated worktree gets its shared `node_modules`.
 *
 * Returns `{ action, cacheDir, nodeModulesPath, reason }` where action is:
 *
 * - `install-cache`: the per-lock-hash cache is missing; install dependencies
 *   into `cacheDir` first (the caller owns that install). Also returned when
 *   `nodeModulesPath` already links to the missing cache path.
 * - `link`: the cache exists and the worktree has no `node_modules`; point
 *   `nodeModulesPath` at this hash's `cacheDir`. The CLI builds a recursive
 *   hard-link tree there; older callers may create a symlink instead.
 * - `reuse`: `nodeModulesPath` is already a legacy symlink to this hash's
 *   cache, and that cache directory really exists. A hard-link tree generated
 *   by the CLI is not reused here; the CLI recognises it by its marker.
 * - `refuse`: the layout is not one this contract may touch; `reason` names
 *   the exact condition. The caller must fall back to the old behaviour.
 *
 * `nodeModulesPath` is always `<repoRoot>/node_modules`; `cacheDir` is always
 * `<workRoot>/.node_modules-cache/<lockHash>/node_modules`, outside the
 * worktree.
 */
export function worktreeDepsPlan({
  repoRoot,
  workRoot,
  lockHash,
  existsSync = defaultExistsSync,
  lstatSync = defaultLstatSync,
  readlinkSync = defaultReadlinkSync,
} = {}) {
  assertAbsoluteish('repoRoot', repoRoot);
  assertAbsoluteish('workRoot', workRoot);
  if (typeof lockHash !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(lockHash)) {
    throw new TypeError(
      'worktreeDepsPlan needs a lockHash that is a single safe path segment, ' +
        'such as the sha256 of package-lock.json.',
    );
  }

  const resolvedRepoRoot = resolve(repoRoot);
  const resolvedWorkRoot = resolve(workRoot);
  const cacheDir = join(
    resolvedWorkRoot,
    WORKTREE_CACHE_DIRECTORY,
    lockHash,
    'node_modules',
  );
  const nodeModulesPath = join(resolvedRepoRoot, 'node_modules');

  if (!GENERATED_WORKTREE_PATTERN.test(basename(resolvedRepoRoot))) {
    return refuse(
      cacheDir,
      nodeModulesPath,
      `"${basename(resolvedRepoRoot)}" is not a generated worktree name ` +
        '(expected <slug>-<12 hex characters>).',
    );
  }

  const gitPath = join(resolvedRepoRoot, '.git');
  if (!existsSync(gitPath)) {
    return refuse(
      cacheDir,
      nodeModulesPath,
      `${gitPath} is missing: the shared cache only applies to a generated git worktree.`,
    );
  }
  let gitStat;
  try {
    gitStat = lstatSync(gitPath);
  } catch {
    return refuse(cacheDir, nodeModulesPath, `Cannot inspect ${gitPath}.`);
  }
  if (!gitStat.isFile()) {
    return refuse(
      cacheDir,
      nodeModulesPath,
      `${gitPath} is not a worktree pointer file: the shared cache only applies ` +
        'to a generated git worktree.',
    );
  }

  if (isInside(resolvedRepoRoot, cacheDir)) {
    return refuse(
      cacheDir,
      nodeModulesPath,
      `Cache directory ${cacheDir} is inside the generated worktree; the shared ` +
        'cache must stay outside it.',
    );
  }

  const cache = inspectCacheDirectory(cacheDir, existsSync, lstatSync);

  // A dangling symlink is not reported by existsSync, but it still occupies
  // node_modules. It is reused only when it already points at this hash's
  // cache; any other link is refused instead of overwritten.
  let nodeModulesStat = null;
  try {
    nodeModulesStat = lstatSync(nodeModulesPath);
  } catch {
    nodeModulesStat = null;
  }
  if (nodeModulesStat !== null || existsSync(nodeModulesPath)) {
    let target = null;
    try {
      if (nodeModulesStat?.isSymbolicLink()) {
        target = resolve(
          dirname(nodeModulesPath),
          readlinkSync(nodeModulesPath, 'utf8'),
        );
      }
    } catch {
      return refuse(
        cacheDir,
        nodeModulesPath,
        `Cannot inspect the existing ${nodeModulesPath}.`,
      );
    }
    if (target === resolve(cacheDir)) {
      if (cache.state === 'missing') {
        return {
          action: 'install-cache',
          cacheDir,
          nodeModulesPath,
          reason:
            `The worktree already links node_modules to the cache for lock hash ` +
            `${lockHash}, but the cache is missing; install dependencies into it first.`,
        };
      }
      if (cache.state === 'unreadable') {
        return refuse(cacheDir, nodeModulesPath, `Cannot inspect ${cacheDir}.`);
      }
      if (cache.state === 'not-directory') {
        return refuse(
          cacheDir,
          nodeModulesPath,
          `Cache path ${cacheDir} exists but is not a directory.`,
        );
      }
      return {
        action: 'reuse',
        cacheDir,
        nodeModulesPath,
        reason: `The worktree already links node_modules to the cache for lock hash ${lockHash}.`,
      };
    }
    return refuse(
      cacheDir,
      nodeModulesPath,
      `${nodeModulesPath} already exists and is not the cache link for lock hash ` +
        `${lockHash}; refusing to replace it.`,
    );
  }

  if (cache.state === 'unreadable') {
    return refuse(cacheDir, nodeModulesPath, `Cannot inspect ${cacheDir}.`);
  }
  if (cache.state === 'not-directory') {
    return refuse(
      cacheDir,
      nodeModulesPath,
      `Cache path ${cacheDir} exists but is not a directory.`,
    );
  }
  if (cache.state === 'directory') {
    return {
      action: 'link',
      cacheDir,
      nodeModulesPath,
      reason: `Cache for lock hash ${lockHash} exists; link it into the worktree.`,
    };
  }

  return {
    action: 'install-cache',
    cacheDir,
    nodeModulesPath,
    reason: `Cache for lock hash ${lockHash} is missing; install dependencies into it first.`,
  };
}
