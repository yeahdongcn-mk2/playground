#!/usr/bin/env node
/**
 * Give every generated worktree a `node_modules` that shares the dependency
 * files of one per-lock-hash cache (Issue #520, t2).
 *
 * The cache lives outside every worktree:
 *
 *   <workRoot>/.node_modules-cache/<lockHash>/node_modules
 *
 * `worktreeDepsPlan` from `scripts/lib/worktree-deps.mjs` (the t1 contract)
 * decides whether the cache must be installed, linked, reused or refused. This
 * CLI adds the filesystem side:
 *
 * - a missing cache gets the worktree's `package.json` + `package-lock.json`
 *   and one `npm ci`, inherited from the caller (same user, same environment);
 * - the worktree's `node_modules` becomes a recursive hard-link tree of the
 *   cache: regular files use `linkSync`, directories `mkdirSync`, and symlinks
 *   are rebuilt with `readlinkSync` + `symlinkSync` (so `.bin` links survive);
 * - a marker inside `node_modules` records which lock hash built the tree, so
 *   only real hard-link trees this script generated are replaced. A real or
 *   foreign `node_modules` is refused with a non-zero exit and a `reclaim` hint;
 *   an unmarked cache entry is treated as an incomplete install and rebuilt;
 * - the lock marker shared by `ci:container` and `screenshots:container`
 *   (`node_modules/.capture-package-lock-hash`) is written whenever a tree is
 *   linked, and repaired on reuse, so the container install step reuses the
 *   hard-link tree instead of replacing it with its own `npm ci`;
 * - a `mkdir` lock under the cache root serialises install / link / prune, the
 *   new tree is built at `node_modules.tmp` and swapped in with `renameSync`,
 *   and SIGINT/SIGTERM remove the temporary tree and an incomplete cache;
 * - `--prune` removes cache hashes neither the current worktree nor any generated
 *   worktree references any more.
 *
 * Defaults: `repoRoot` is the current directory and `workRoot` is its parent.
 * `--status` prints only the action and cache path, `--dry-run` prints the
 * whole plan, and neither changes the filesystem. `WORKTREE_DEPS_NPM` can
 * replace the `npm` executable (the unit tests use a fake one).
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  GENERATED_WORKTREE_PATTERN,
  WORKTREE_CACHE_DIRECTORY,
  worktreeDepsPlan,
} from './lib/worktree-deps.mjs';
import { CAPTURE_LOCK_HASH_FILE } from './run-container-capture.mjs';

/** Value stored in every marker this script writes. */
export const WORKTREE_DEPS_GENERATOR = 'scripts/worktree-deps.mjs';

/** Marker inside the linked `node_modules`, identifying this script's tree. */
export const WORKTREE_DEPS_MARKER = '.worktree-deps.json';

/** Marker inside a cache entry, written only after a successful `npm ci`. */
export const WORKTREE_DEPS_CACHE_MARKER = '.worktree-deps-cache.json';

/**
 * File name of the lock marker `ci:container` and `screenshots:container`
 * share inside `node_modules`. Writing it while linking keeps the container
 * install condition false, so neither entry replaces the hard-link tree with
 * its own `npm ci` and deletes this script's marker.
 */
const CAPTURE_LOCK_HASH_MARKER_NAME = basename(CAPTURE_LOCK_HASH_FILE);

const MARKER_VERSION = 1;
const LOCK_DIRECTORY = '.lock';
const LOCK_OWNER_FILE = 'owner.json';
const LOCK_TIMEOUT_MS = 10 * 60_000;
const LOCK_POLL_MS = 50;
/** A lock without a readable owner is stale after this long. */
const LOCK_ORPHAN_MS = 5_000;
/** A lock older than this is considered abandoned even if its pid looks alive. */
const LOCK_MAX_AGE_MS = 30 * 60_000;
const NPM_COMMAND = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const NPM_CI_ARGS = ['ci', '--no-audit', '--no-fund'];
const CACHE_HASH_PATTERN = /^[0-9a-f]{64}$/;
/** t1's one-safe-path-segment rule for a lock hash. */
const LOCK_HASH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The child `npm ci` currently running, if any. */
let activeChild = null;
/** Signal received while a run is in flight. */
let interruptedSignal = null;
/** Cache entry being installed, removed again when the run fails. */
let installingCacheParent = null;

/**
 * Resolve the two directories the shared cache needs.
 *
 * The returned `repoRoot` / `workRoot` are absolute; `cacheRoot` is
 * `<workRoot>/.node_modules-cache`.
 */
export function resolveWorktreeDepsPaths({
  repoRoot = process.cwd(),
  workRoot = dirname(resolve(repoRoot)),
} = {}) {
  const resolvedRepoRoot = resolve(repoRoot);
  const resolvedWorkRoot = resolve(workRoot);
  return {
    repoRoot: resolvedRepoRoot,
    workRoot: resolvedWorkRoot,
    cacheRoot: join(resolvedWorkRoot, WORKTREE_CACHE_DIRECTORY),
  };
}

/** SHA-256 of the lockfile text, used as the cache key. */
export function hashLockfile(lockfileText) {
  return createHash('sha256').update(lockfileText).digest('hex');
}

/** Read `<repoRoot>/package-lock.json` and return its cache key. */
export function readLockHash(repoRoot) {
  return hashLockfile(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8'));
}

/**
 * Read this script's marker from a linked `node_modules`, or `null` when the
 * directory is missing, foreign or carries an unrecognised marker.
 */
export function readWorktreeMarker(nodeModulesPath) {
  try {
    const parsed = JSON.parse(
      readFileSync(join(nodeModulesPath, WORKTREE_DEPS_MARKER), 'utf8'),
    );
    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      parsed.generator !== WORKTREE_DEPS_GENERATOR ||
      parsed.version !== MARKER_VERSION ||
      typeof parsed.lockHash !== 'string' ||
      !CACHE_HASH_PATTERN.test(parsed.lockHash)
    ) {
      return null;
    }
    return { lockHash: parsed.lockHash };
  } catch {
    return null;
  }
}

/**
 * The marker branch must only trust a real directory this script linked. A
 * symlink to another worktree's node_modules would otherwise inherit that
 * tree's marker and be mistaken for our own tree.
 */
function readOwnMarker(nodeModulesPath) {
  try {
    const stat = lstatSync(nodeModulesPath);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
  } catch {
    return null;
  }
  return readWorktreeMarker(nodeModulesPath);
}

function isDirectory(path) {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function cacheMarkerPath(cacheParent) {
  return join(cacheParent, WORKTREE_DEPS_CACHE_MARKER);
}

function isCacheReady(cacheParent, lockHash) {
  if (!isDirectory(join(cacheParent, 'node_modules'))) return false;
  try {
    const parsed = JSON.parse(readFileSync(cacheMarkerPath(cacheParent), 'utf8'));
    return (
      parsed !== null &&
      typeof parsed === 'object' &&
      parsed.generator === WORKTREE_DEPS_GENERATOR &&
      parsed.lockHash === lockHash
    );
  } catch {
    return false;
  }
}

function planResult(action, cacheDir, nodeModulesPath, reason) {
  return { action, cacheDir, nodeModulesPath, reason };
}

/**
 * Run the t1 layout checks while pretending `node_modules` is absent.
 *
 * A marker shortcut must never weaken the generated-worktree guard in
 * `worktreeDepsPlan`: a normal clone that happens to contain this script's
 * marker must still be refused. The real node_modules is handled by the marker
 * branch; this probe only reuses t1's name, `.git`, cache-location and cache
 * state validation.
 */
function planLayoutOnly({ repoRoot, workRoot, lockHash, nodeModulesPath }) {
  const target = resolve(nodeModulesPath);
  return worktreeDepsPlan({
    repoRoot,
    workRoot,
    lockHash,
    existsSync: (path) => (resolve(path) === target ? false : existsSync(path)),
    lstatSync: (path) => {
      if (resolve(path) === target) {
        const error = new Error(`ENOENT: ${path}`);
        error.code = 'ENOENT';
        throw error;
      }
      return lstatSync(path);
    },
  });
}

/**
 * Decide what this worktree needs, including the marker this script writes.
 *
 * The t1 `worktreeDepsPlan` remains the authority for unknown layouts: a
 * foreign `node_modules` is still refused, and a legacy symlink into the cache
 * is still reused. A hard-link tree this script generated is recognised by its
 * marker; a lock-hash change rebuilds that tree from the new cache.
 */
export function planWorktreeDeps({ repoRoot, workRoot, lockHash }) {
  if (typeof lockHash !== 'string' || !LOCK_HASH_PATTERN.test(lockHash)) {
    throw new TypeError(
      'planWorktreeDeps needs a lockHash that is a single safe path segment, ' +
        'such as the sha256 of package-lock.json.',
    );
  }
  const paths = resolveWorktreeDepsPaths({ repoRoot, workRoot });
  const cacheDir = join(paths.cacheRoot, lockHash, 'node_modules');
  const cacheParent = dirname(cacheDir);
  const nodeModulesPath = join(paths.repoRoot, 'node_modules');
  const cacheReady = isCacheReady(cacheParent, lockHash);
  const marker = readOwnMarker(nodeModulesPath);

  if (marker !== null) {
    const layout = planLayoutOnly({ repoRoot: paths.repoRoot, workRoot: paths.workRoot, lockHash, nodeModulesPath });
    if (layout.action === 'refuse') return layout;
    if (!cacheReady) {
      return planResult(
        'install-cache',
        cacheDir,
        nodeModulesPath,
        `The worktree tree was generated for lock hash ${marker.lockHash}, ` +
          `but the cache for ${lockHash} is missing or incomplete; install it first.`,
      );
    }
    if (marker.lockHash === lockHash) {
      return planResult(
        'reuse',
        cacheDir,
        nodeModulesPath,
        `The worktree already hard-links node_modules to the cache for lock hash ${lockHash}.`,
      );
    }
    return planResult(
      'link',
      cacheDir,
      nodeModulesPath,
      `The worktree tree uses lock hash ${marker.lockHash}; replace it with the ` +
        `cache for ${lockHash}.`,
    );
  }

  const plan = worktreeDepsPlan({ repoRoot: paths.repoRoot, workRoot: paths.workRoot, lockHash });
  if (plan.action !== 'refuse' && !cacheReady) {
    return planResult(
      'install-cache',
      cacheDir,
      nodeModulesPath,
      plan.reason,
    );
  }
  return plan;
}

function readLockOwner(lockPath) {
  try {
    return JSON.parse(readFileSync(join(lockPath, LOCK_OWNER_FILE), 'utf8'));
  } catch {
    return null;
  }
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error !== null && typeof error === 'object' && error.code === 'EPERM';
  }
}

function isStaleLock(lockPath) {
  let ageMs;
  try {
    ageMs = Date.now() - lstatSync(lockPath).mtimeMs;
  } catch {
    return false;
  }
  const owner = readLockOwner(lockPath);
  if (owner === null) return ageMs > LOCK_ORPHAN_MS;
  if (ageMs > LOCK_MAX_AGE_MS) return true;
  return !isProcessAlive(owner.pid);
}

function makeInterruptedError() {
  const error = new Error(`Interrupted by ${interruptedSignal}.`);
  error.name = 'WorktreeDepsInterrupted';
  return error;
}

function throwIfInterrupted() {
  if (interruptedSignal === null) return;
  throw makeInterruptedError();
}

async function acquireLock(cacheRoot) {
  mkdirSync(cacheRoot, { recursive: true });
  const lockPath = join(cacheRoot, LOCK_DIRECTORY);
  const deadline = Date.now() + LOCK_TIMEOUT_MS;

  for (;;) {
    throwIfInterrupted();
    try {
      mkdirSync(lockPath);
      writeFileSync(
        join(lockPath, LOCK_OWNER_FILE),
        `${JSON.stringify({ pid: process.pid, at: new Date().toISOString() })}\n`,
      );
      return lockPath;
    } catch (error) {
      if (error === null || typeof error !== 'object' || error.code !== 'EEXIST') {
        throw error;
      }
    }
    if (isStaleLock(lockPath)) {
      rmSync(lockPath, { recursive: true, force: true });
      continue;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `Timed out after ${LOCK_TIMEOUT_MS}ms waiting for ${lockPath}; ` +
          'another worktree dependency run is still active.',
      );
    }
    await delay(LOCK_POLL_MS);
  }
}

function releaseLock(lockPath) {
  rmSync(lockPath, { recursive: true, force: true });
}

function cleanupStaleArtifacts(repoRoot) {
  let entries;
  try {
    entries = readdirSync(repoRoot, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('node_modules.tmp') || entry.name.startsWith('node_modules.stale-')) {
      rmSync(join(repoRoot, entry.name), { recursive: true, force: true });
    }
  }
}

function runNpmCi(cwd) {
  return new Promise((resolveCi, rejectCi) => {
    const command = process.env.WORKTREE_DEPS_NPM || NPM_COMMAND;
    const child = spawn(command, NPM_CI_ARGS, {
      cwd,
      env: process.env,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    activeChild = child;
    child.once('error', (error) => {
      activeChild = null;
      rejectCi(interruptedSignal === null ? error : makeInterruptedError());
    });
    child.once('exit', (code, signal) => {
      activeChild = null;
      if (interruptedSignal !== null) {
        rejectCi(makeInterruptedError());
        return;
      }
      if (signal !== null) {
        rejectCi(new Error(`npm ci was stopped by ${signal}.`));
        return;
      }
      if (code !== 0) {
        rejectCi(new Error(`npm ci exited with code ${code}.`));
        return;
      }
      resolveCi();
    });
  });
}

async function installCache({ repoRoot, cacheParent, lockHash }) {
  rmSync(cacheParent, { recursive: true, force: true });
  mkdirSync(cacheParent, { recursive: true });
  installingCacheParent = cacheParent;
  try {
    copyFileSync(join(repoRoot, 'package.json'), join(cacheParent, 'package.json'));
    copyFileSync(
      join(repoRoot, 'package-lock.json'),
      join(cacheParent, 'package-lock.json'),
    );
    await runNpmCi(cacheParent);
    throwIfInterrupted();
    if (!isDirectory(join(cacheParent, 'node_modules'))) {
      throw new Error(`npm ci did not create ${join(cacheParent, 'node_modules')}.`);
    }
    writeFileSync(
      cacheMarkerPath(cacheParent),
      `${JSON.stringify({
        generator: WORKTREE_DEPS_GENERATOR,
        version: MARKER_VERSION,
        lockHash,
      })}\n`,
    );
  } catch (error) {
    rmSync(cacheParent, { recursive: true, force: true });
    throw error;
  } finally {
    installingCacheParent = null;
  }
}

function linkTree(sourceDir, targetDir) {
  mkdirSync(targetDir, { recursive: true });
  for (const entry of readdirSync(sourceDir, { withFileTypes: true })) {
    const source = join(sourceDir, entry.name);
    const target = join(targetDir, entry.name);
    if (entry.isSymbolicLink()) {
      symlinkSync(readlinkSync(source), target);
    } else if (entry.isDirectory()) {
      linkTree(source, target);
    } else if (entry.isFile()) {
      linkSync(source, target);
    } else {
      throw new Error(`Unsupported cache entry type: ${source}`);
    }
  }
}

function writeWorktreeMarker(nodeModulesPath, lockHash) {
  writeFileSync(
    join(nodeModulesPath, WORKTREE_DEPS_MARKER),
    `${JSON.stringify({
      generator: WORKTREE_DEPS_GENERATOR,
      version: MARKER_VERSION,
      lockHash,
    })}\n`,
  );
}

function captureLockHashMarkerPath(nodeModulesPath) {
  return join(nodeModulesPath, CAPTURE_LOCK_HASH_MARKER_NAME);
}

/**
 * Write the container lock marker in the same format
 * `ensureContainerDependencies` writes (`<sha256>\n`).
 *
 * The hard-link tree may already carry a cache-owned, hard-linked marker; it is
 * removed first so truncating it never rewrites the shared cache file.
 */
function writeCaptureLockHashMarker(nodeModulesPath, lockHash) {
  const markerPath = captureLockHashMarkerPath(nodeModulesPath);
  rmSync(markerPath, { force: true });
  writeFileSync(markerPath, `${lockHash}\n`);
}

/** Restore a missing or stale container lock marker without relinking. */
function ensureCaptureLockHashMarker(nodeModulesPath, lockHash) {
  let current = null;
  try {
    current = readFileSync(captureLockHashMarkerPath(nodeModulesPath), 'utf8');
  } catch {
    current = null;
  }
  if (current === `${lockHash}\n`) return;
  writeCaptureLockHashMarker(nodeModulesPath, lockHash);
}

function pathExists(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function activateTree(repoRoot, tmpPath, lockHash) {
  const nodeModulesPath = join(repoRoot, 'node_modules');
  writeWorktreeMarker(tmpPath, lockHash);
  writeCaptureLockHashMarker(tmpPath, lockHash);
  const backupPath = join(repoRoot, `node_modules.stale-${process.pid}`);
  rmSync(backupPath, { recursive: true, force: true });
  let hadExisting = false;
  if (pathExists(nodeModulesPath)) {
    renameSync(nodeModulesPath, backupPath);
    hadExisting = true;
  }
  try {
    renameSync(tmpPath, nodeModulesPath);
  } catch (error) {
    if (hadExisting) renameSync(backupPath, nodeModulesPath);
    throw error;
  }
  if (hadExisting) rmSync(backupPath, { recursive: true, force: true });
}

function linkWorktree({ repoRoot, cacheDir, lockHash }) {
  const nodeModulesPath = join(repoRoot, 'node_modules');
  const tmpPath = join(repoRoot, 'node_modules.tmp');
  rmSync(tmpPath, { recursive: true, force: true });
  try {
    linkTree(cacheDir, tmpPath);
    throwIfInterrupted();
    activateTree(repoRoot, tmpPath, lockHash);
  } catch (error) {
    rmSync(tmpPath, { recursive: true, force: true });
    throw error;
  }
  return nodeModulesPath;
}

function collectReferencedHashes(workRoot) {
  const hashes = new Set();
  let entries;
  try {
    entries = readdirSync(workRoot, { withFileTypes: true });
  } catch {
    return hashes;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !GENERATED_WORKTREE_PATTERN.test(entry.name)) continue;
    const nodeModulesPath = join(workRoot, entry.name, 'node_modules');
    const marker = readWorktreeMarker(nodeModulesPath);
    if (marker !== null) {
      hashes.add(marker.lockHash);
      continue;
    }
    try {
      if (!lstatSync(nodeModulesPath).isSymbolicLink()) continue;
      const target = resolve(dirname(nodeModulesPath), readlinkSync(nodeModulesPath));
      const parts = target.split(sep);
      const index = parts.lastIndexOf(WORKTREE_CACHE_DIRECTORY);
      const hash = index >= 0 ? parts[index + 1] : undefined;
      if (hash !== undefined && CACHE_HASH_PATTERN.test(hash)) hashes.add(hash);
    } catch {
      // A missing or unreadable node_modules references nothing.
    }
  }
  return hashes;
}

function pruneCaches({ workRoot, cacheRoot, currentHash, dryRun }) {
  const keep = collectReferencedHashes(workRoot);
  keep.add(currentHash);
  let entries;
  try {
    entries = readdirSync(cacheRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const removed = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !CACHE_HASH_PATTERN.test(entry.name)) continue;
    if (keep.has(entry.name)) continue;
    const path = join(cacheRoot, entry.name);
    removed.push(path);
    if (!dryRun) rmSync(path, { recursive: true, force: true });
  }
  return removed;
}

/**
 * Parse CLI arguments.
 *
 * `--status` and `--dry-run` are read-only; `--prune` removes cache hashes that
 * no generated worktree references. `repoRoot` defaults to `cwd`, `workRoot`
 * to `dirname(repoRoot)`.
 */
export function parseWorktreeDepsArgs(argv, cwd = process.cwd()) {
  let repoRoot = cwd;
  let workRoot = null;
  let status = false;
  let dryRun = false;
  let prune = false;
  let help = false;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--status') {
      status = true;
    } else if (argument === '--dry-run') {
      dryRun = true;
    } else if (argument === '--prune') {
      prune = true;
    } else if (argument === '--help' || argument === '-h') {
      help = true;
    } else if (argument === '--repo-root') {
      index += 1;
      const value = argv[index];
      if (value === undefined) throw new Error('--repo-root needs a path.');
      repoRoot = resolve(cwd, value);
    } else if (argument === '--work-root') {
      index += 1;
      const value = argv[index];
      if (value === undefined) throw new Error('--work-root needs a path.');
      workRoot = resolve(cwd, value);
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }

  if (status && prune) throw new Error('--status and --prune cannot be combined.');
  const resolvedRepoRoot = resolve(repoRoot);
  const resolvedWorkRoot = workRoot === null ? dirname(resolvedRepoRoot) : resolve(workRoot);
  const mode = help ? 'help' : prune ? 'prune' : status ? 'status' : dryRun ? 'dry-run' : 'run';
  return { mode, repoRoot: resolvedRepoRoot, workRoot: resolvedWorkRoot, dryRun };
}

function printHelp(stdout) {
  stdout.write(
    [
      'Usage: node scripts/worktree-deps.mjs [options]',
      '',
      'Share one node_modules cache between generated git worktrees.',
      '',
      'Options:',
      '  --status             Report the action and cache path, change nothing.',
      '  --dry-run            Print the full plan, change nothing.',
      '  --prune              Remove cache hashes no generated worktree references.',
      '  --repo-root <path>   Worktree to link (default: current directory).',
      '  --work-root <path>   Parent holding .node_modules-cache (default: parent of repo-root).',
      '  --help               Show this help.',
      '',
      `Environment: WORKTREE_DEPS_NPM overrides the npm executable (default: ${NPM_COMMAND}).`,
      '',
    ].join('\n'),
  );
}

function formatRefusal(nodeModulesPath, reason, reclaim) {
  const hint = reclaim
    ? '[worktree-deps] reclaim it first (the worktree reclaim step), then retry.\n'
    : '';
  return `[worktree-deps] refusing to replace ${nodeModulesPath}: ${reason}\n${hint}`;
}

function isForeignNodeModules({ repoRoot, workRoot, lockHash, nodeModulesPath }) {
  if (!pathExists(nodeModulesPath)) return false;
  if (readOwnMarker(nodeModulesPath) !== null) return false;
  // Do not suggest reclaiming for a layout or cache problem: the t1 plan
  // refuses those for reasons a reclaim cannot fix.
  const layout = planLayoutOnly({ repoRoot, workRoot, lockHash, nodeModulesPath });
  return layout.action !== 'refuse';
}

async function run({ mode, repoRoot, workRoot, dryRun }, { stdout, stderr }) {
  if (mode === 'help') {
    printHelp(stdout);
    return 0;
  }
  if (!existsSync(join(repoRoot, 'package-lock.json'))) {
    stderr.write(`[worktree-deps] ${join(repoRoot, 'package-lock.json')} is missing.\n`);
    return 1;
  }

  const lockHash = readLockHash(repoRoot);
  const paths = resolveWorktreeDepsPaths({ repoRoot, workRoot });
  const cacheParent = join(paths.cacheRoot, lockHash);
  const cacheRoot = paths.cacheRoot;

  if (mode === 'status' || mode === 'dry-run') {
    const plan = planWorktreeDeps({ repoRoot, workRoot, lockHash });
    if (mode === 'status') {
      stdout.write(`${JSON.stringify({ action: plan.action, cacheDir: plan.cacheDir })}\n`);
    } else {
      stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    }
    return 0;
  }

  if (mode === 'prune' && !existsSync(cacheRoot)) {
    stdout.write('[worktree-deps] no shared cache to prune.\n');
    return 0;
  }

  const onSignal = (signal) => {
    if (interruptedSignal !== null) return;
    interruptedSignal = signal;
    if (activeChild !== null && activeChild.exitCode === null) {
      activeChild.kill('SIGTERM');
    }
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  let lockPath = null;
  try {
    lockPath = await acquireLock(cacheRoot);
    throwIfInterrupted();
    cleanupStaleArtifacts(repoRoot);

    if (mode === 'prune') {
      const removed = pruneCaches({
        workRoot,
        cacheRoot,
        currentHash: lockHash,
        dryRun,
      });
      if (removed.length === 0) {
        stdout.write('[worktree-deps] no stale cache hashes to prune.\n');
      } else {
        const verb = dryRun ? 'would prune' : 'pruned';
        for (const path of removed) stdout.write(`[worktree-deps] ${verb} ${path}\n`);
      }
      return 0;
    }

    let plan = planWorktreeDeps({ repoRoot, workRoot, lockHash });
    if (plan.action === 'refuse') {
      stderr.write(
        formatRefusal(
          plan.nodeModulesPath,
          plan.reason,
          isForeignNodeModules({
            repoRoot,
            workRoot,
            lockHash,
            nodeModulesPath: plan.nodeModulesPath,
          }),
        ),
      );
      return 1;
    }
    if (plan.action === 'install-cache') {
      await installCache({ repoRoot, cacheParent, lockHash });
      throwIfInterrupted();
      plan = planWorktreeDeps({ repoRoot, workRoot, lockHash });
    }
    if (plan.action === 'refuse') {
      stderr.write(
        formatRefusal(
          plan.nodeModulesPath,
          plan.reason,
          isForeignNodeModules({
            repoRoot,
            workRoot,
            lockHash,
            nodeModulesPath: plan.nodeModulesPath,
          }),
        ),
      );
      return 1;
    }
    if (plan.action === 'reuse') {
      ensureCaptureLockHashMarker(plan.nodeModulesPath, lockHash);
      stdout.write(`[worktree-deps] ${plan.reason}\n`);
      return 0;
    }
    if (plan.action !== 'link') {
      throw new Error(`Unexpected plan action: ${plan.action}`);
    }
    const nodeModulesPath = linkWorktree({ repoRoot, cacheDir: plan.cacheDir, lockHash });
    stdout.write(`[worktree-deps] linked ${nodeModulesPath} to ${plan.cacheDir}\n`);
    return 0;
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.name === 'WorktreeDepsInterrupted') {
      stderr.write(`[worktree-deps] ${error.message}\n`);
      return interruptedSignal === 'SIGINT' ? 130 : 143;
    }
    throw error;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    if (installingCacheParent !== null) {
      rmSync(installingCacheParent, { recursive: true, force: true });
      installingCacheParent = null;
    }
    rmSync(join(repoRoot, 'node_modules.tmp'), { recursive: true, force: true });
    if (lockPath !== null) releaseLock(lockPath);
  }
}

/** CLI entry point; returns the process exit code. */
export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  try {
    const options = parseWorktreeDepsArgs(argv);
    return await run(options, { stdout, stderr });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr.write(`[worktree-deps] ${message}\n`);
    return 1;
  }
}

const invokedPath = process.argv[1] === undefined ? null : resolve(process.argv[1]);
if (invokedPath !== null && invokedPath === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`[worktree-deps] ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    },
  );
}
