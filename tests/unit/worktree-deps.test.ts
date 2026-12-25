import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CAPTURE_LOCK_HASH_FILE } from '../../scripts/run-container-capture.mjs';
import {
  WORKTREE_DEPS_GENERATOR,
  WORKTREE_DEPS_MARKER,
  hashLockfile,
  parseWorktreeDepsArgs,
  readWorktreeMarker,
  resolveWorktreeDepsPaths,
} from '../../scripts/worktree-deps.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'worktree-deps.mjs');
const CACHE_DIRECTORY = '.node_modules-cache';
const WORKTREE_A = 'plan-520-t2-aaaaaaaaaaaa';
const WORKTREE_B = 'plan-520-t2-bbbbbbbbbbbb';

/**
 * Explicit budget for every case that launches the worktree-deps CLI.
 *
 * Each CLI run spawns a real Node process (and the fake npm spawns another),
 * and the lock-change cases run several of them in sequence. On a host running
 * multiple container CI jobs at once those spawns can exceed Vitest's 5000ms
 * default even when the script exits normally. Cases with their own explicit
 * timeout keep it; this file-level default covers the rest. Assertions, case
 * counts and the child-process timeout are unchanged.
 */
const WORKTREE_DEPS_TEST_TIMEOUT_MS = 30_000;
vi.setConfig({ testTimeout: WORKTREE_DEPS_TEST_TIMEOUT_MS });

const LOCK_BODY_A = JSON.stringify({
  name: 'fake-worktree',
  version: '1.0.0',
  lockfileVersion: 3,
  requires: true,
  packages: { '': { name: 'fake-worktree', version: '1.0.0' } },
});
const LOCK_BODY_B = JSON.stringify({
  name: 'fake-worktree',
  version: '2.0.0',
  lockfileVersion: 3,
  requires: true,
  packages: { '': { name: 'fake-worktree', version: '2.0.0' } },
});

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix = 'worktree-deps-cli-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeWorktree(
  workRoot: string,
  name: string,
  lockBody = LOCK_BODY_A,
): string {
  const repoRoot = join(workRoot, name);
  mkdirSync(repoRoot, { recursive: true });
  writeFileSync(join(repoRoot, '.git'), 'gitdir: /main/.git/worktrees/example\n');
  writeFileSync(
    join(repoRoot, 'package.json'),
    `${JSON.stringify({ name: 'fake-worktree', version: '1.0.0', private: true })}\n`,
  );
  writeFileSync(join(repoRoot, 'package-lock.json'), lockBody);
  return repoRoot;
}

function cacheParentFor(workRoot: string, lockBody: string): string {
  return join(workRoot, CACHE_DIRECTORY, hashLockfile(lockBody));
}

function cacheNodeModulesFor(workRoot: string, lockBody: string): string {
  return join(cacheParentFor(workRoot, lockBody), 'node_modules');
}

const FAKE_NPM_SOURCE = `
import { appendFileSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const logPath = process.env.FAKE_NPM_LOG;
if (logPath !== undefined) {
  appendFileSync(
    logPath,
    JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }) + '\\n',
  );
}
const sleepMs = Number(process.env.FAKE_NPM_SLEEP_MS ?? '0');
if (Number.isFinite(sleepMs) && sleepMs > 0) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, sleepMs);
}
if (process.env.FAKE_NPM_FAIL === '1') {
  console.error('fake npm: requested failure');
  process.exit(1);
}
const nodeModules = join(process.cwd(), 'node_modules');
mkdirSync(join(nodeModules, 'fake-pkg', 'nested'), { recursive: true });
mkdirSync(join(nodeModules, '@scope', 'pkg'), { recursive: true });
mkdirSync(join(nodeModules, '.bin'), { recursive: true });
writeFileSync(join(nodeModules, 'fake-pkg', 'index.js'), 'module.exports = "fake";\\n');
writeFileSync(join(nodeModules, 'fake-pkg', 'nested', 'value.js'), 'export const value = 1;\\n');
writeFileSync(join(nodeModules, 'fake-pkg', 'cli.js'), '#!/usr/bin/env node\\n');
writeFileSync(join(nodeModules, '@scope', 'pkg', 'index.js'), 'module.exports = "scoped";\\n');
try {
  symlinkSync('../fake-pkg/cli.js', join(nodeModules, '.bin', 'fake-pkg'));
} catch {
  // A retried install would recreate an existing link; not interesting here.
}
process.exit(0);
`;

interface FakeNpm {
  env: NodeJS.ProcessEnv;
  logPath: string;
}

function createFakeNpm(): FakeNpm {
  const root = makeTempDir('worktree-deps-npm-');
  const binDir = join(root, 'bin');
  mkdirSync(binDir, { recursive: true });
  const logPath = join(root, 'calls.ndjson');
  writeFileSync(logPath, '');
  const npmPath = join(binDir, process.platform === 'win32' ? 'npm.cmd' : 'npm');
  writeFileSync(npmPath, `#!/usr/bin/env node\n${FAKE_NPM_SOURCE}`);
  chmodSync(npmPath, 0o755);
  return {
    env: { WORKTREE_DEPS_NPM: npmPath, FAKE_NPM_LOG: logPath },
    logPath,
  };
}

interface NpmCall {
  cwd: string;
  args: string[];
}

function readNpmCalls(logPath: string): NpmCall[] {
  return readFileSync(logPath, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as NpmCall);
}

interface CliResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

function startCli(
  cwd: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): { child: ChildProcess; result: Promise<CliResult> } {
  const child = spawn(process.execPath, [SCRIPT, ...args], {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  const result = new Promise<CliResult>((resolveResult, rejectResult) => {
    child.once('error', rejectResult);
    child.once('close', (code, signal) => {
      resolveResult({ code, signal, stdout, stderr });
    });
  });
  return { child, result };
}

function runCli(
  cwd: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<CliResult> {
  return startCli(cwd, args, env).result;
}

function waitForLogLine(logPath: string, timeoutMs = 5_000): Promise<void> {
  return new Promise((resolveWait, rejectWait) => {
    const deadline = Date.now() + timeoutMs;
    const poll = () => {
      try {
        if (readFileSync(logPath, 'utf8').trim() !== '') {
          resolveWait();
          return;
        }
      } catch {
        // The fake npm has not created the log yet.
      }
      if (Date.now() > deadline) {
        rejectWait(new Error(`Timed out waiting for ${logPath} to gain a line.`));
        return;
      }
      setTimeout(poll, 25);
    };
    poll();
  });
}

describe('worktree-deps CLI arguments and paths', () => {
  it('hashes lockfile text and resolves the default cache locations', () => {
    const hash = hashLockfile(LOCK_BODY_A);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(hashLockfile(LOCK_BODY_B));

    const paths = resolveWorktreeDepsPaths({
      repoRoot: '/tmp/work/plan-520-t2-aaaaaaaaaaaa',
    });
    expect(paths.workRoot).toBe('/tmp/work');
    expect(paths.cacheRoot).toBe('/tmp/work/.node_modules-cache');

    const parsed = parseWorktreeDepsArgs(
      ['--dry-run', '--repo-root', 'tree', '--work-root', 'shared'],
      '/tmp/base',
    );
    expect(parsed).toEqual({
      mode: 'dry-run',
      repoRoot: '/tmp/base/tree',
      workRoot: '/tmp/base/shared',
      dryRun: true,
    });
    expect(() => parseWorktreeDepsArgs(['--status', '--prune'])).toThrow(
      /cannot be combined/,
    );
    expect(() => parseWorktreeDepsArgs(['--bogus'])).toThrow(/Unknown argument/);
  });
});

describe('worktree-deps shared cache', () => {
  it('hard-links two generated worktrees to one cache inode with one npm ci', async () => {
    const workRoot = makeTempDir();
    const treeA = makeWorktree(workRoot, WORKTREE_A);
    const treeB = makeWorktree(workRoot, WORKTREE_B);
    const fakeNpm = createFakeNpm();

    const first = await runCli(treeA, [], fakeNpm.env);
    expect(first.code).toBe(0);
    const second = await runCli(treeB, [], fakeNpm.env);
    expect(second.code).toBe(0);

    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(1);
    const calls = readNpmCalls(fakeNpm.logPath);
    expect(calls[0]?.args[0]).toBe('ci');
    expect(calls[0]?.cwd).toBe(cacheParentFor(workRoot, LOCK_BODY_A));

    const cacheFile = join(cacheNodeModulesFor(workRoot, LOCK_BODY_A), 'fake-pkg', 'index.js');
    const fileA = join(treeA, 'node_modules', 'fake-pkg', 'index.js');
    const fileB = join(treeB, 'node_modules', 'fake-pkg', 'index.js');
    expect(statSync(fileA).ino).toBe(statSync(cacheFile).ino);
    expect(statSync(fileB).ino).toBe(statSync(cacheFile).ino);
    expect(statSync(fileB).ino).toBe(statSync(fileA).ino);
    expect(statSync(fileB).nlink).toBeGreaterThanOrEqual(2);

    for (const relativePath of [
      ['fake-pkg', 'nested', 'value.js'],
      ['@scope', 'pkg', 'index.js'],
    ]) {
      const cacheNested = join(cacheNodeModulesFor(workRoot, LOCK_BODY_A), ...relativePath);
      const treeNested = join(treeB, 'node_modules', ...relativePath);
      expect(statSync(treeNested).ino).toBe(statSync(cacheNested).ino);
    }

    const binLink = join(treeB, 'node_modules', '.bin', 'fake-pkg');
    expect(lstatSync(binLink).isSymbolicLink()).toBe(true);
    expect(readlinkSync(binLink)).toBe('../fake-pkg/cli.js');
    expect(existsSync(join(treeB, 'node_modules', WORKTREE_DEPS_MARKER))).toBe(true);

    const marker = JSON.parse(
      readFileSync(join(treeB, 'node_modules', WORKTREE_DEPS_MARKER), 'utf8'),
    ) as { lockHash: string };
    expect(marker.lockHash).toBe(hashLockfile(LOCK_BODY_A));

    // The container entries read this shared marker; a linked tree must carry
    // it so ci:container / screenshots:container never replace it with npm ci.
    for (const tree of [treeA, treeB]) {
      expect(readFileSync(join(tree, CAPTURE_LOCK_HASH_FILE), 'utf8')).toBe(
        `${hashLockfile(LOCK_BODY_A)}\n`,
      );
    }

    const third = await runCli(treeB, [], fakeNpm.env);
    expect(third.code).toBe(0);
    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(1);
  });

  it('reports status and dry-run plans without installing or creating the cache', async () => {
    const workRoot = makeTempDir();
    const tree = makeWorktree(workRoot, WORKTREE_A);
    const fakeNpm = createFakeNpm();
    const cacheDir = cacheNodeModulesFor(workRoot, LOCK_BODY_A);

    const status = await runCli(tree, ['--status'], fakeNpm.env);
    expect(status.code).toBe(0);
    expect(JSON.parse(status.stdout.trim())).toEqual({
      action: 'install-cache',
      cacheDir,
    });

    const dryRun = await runCli(tree, ['--dry-run'], fakeNpm.env);
    expect(dryRun.code).toBe(0);
    const plan = JSON.parse(dryRun.stdout) as { action: string; cacheDir: string; reason: string };
    expect(plan.action).toBe('install-cache');
    expect(plan.cacheDir).toBe(cacheDir);
    expect(plan.reason).toMatch(/missing/);
    expect(existsSync(cacheParentFor(workRoot, LOCK_BODY_A))).toBe(false);
    expect(existsSync(join(tree, 'node_modules'))).toBe(false);
    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(0);
  });

  it('reports reuse for a worktree this script already linked', async () => {
    const workRoot = makeTempDir();
    const tree = makeWorktree(workRoot, WORKTREE_A);
    const fakeNpm = createFakeNpm();

    expect((await runCli(tree, [], fakeNpm.env)).code).toBe(0);
    const status = await runCli(tree, ['--status'], fakeNpm.env);
    expect(status.code).toBe(0);
    expect(JSON.parse(status.stdout.trim())).toEqual({
      action: 'reuse',
      cacheDir: cacheNodeModulesFor(workRoot, LOCK_BODY_A),
    });
    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(1);
  });

  it('repairs a missing or stale container lock marker on reuse', async () => {
    const workRoot = makeTempDir();
    const tree = makeWorktree(workRoot, WORKTREE_A);
    const fakeNpm = createFakeNpm();
    const lockHash = hashLockfile(LOCK_BODY_A);
    const markerPath = join(tree, CAPTURE_LOCK_HASH_FILE);

    expect((await runCli(tree, [], fakeNpm.env)).code).toBe(0);
    expect(readFileSync(markerPath, 'utf8')).toBe(`${lockHash}\n`);

    rmSync(markerPath, { force: true });
    const healedMissing = await runCli(tree, [], fakeNpm.env);
    expect(healedMissing.code).toBe(0);
    expect(healedMissing.stdout).toMatch(/already hard-links/);
    expect(readFileSync(markerPath, 'utf8')).toBe(`${lockHash}\n`);

    for (const stale of [
      '',
      'not-a-lock-hash\n',
      `${hashLockfile(LOCK_BODY_B)}\n`,
      lockHash,
    ]) {
      writeFileSync(markerPath, stale);
      const healed = await runCli(tree, [], fakeNpm.env);
      expect(healed.code).toBe(0);
      expect(healed.stdout).toMatch(/already hard-links/);
      expect(readFileSync(markerPath, 'utf8')).toBe(`${lockHash}\n`);
    }

    // Repairing the marker must still be the reuse action, not a relink.
    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(1);
    const status = await runCli(tree, ['--status'], fakeNpm.env);
    expect(status.code).toBe(0);
    expect(JSON.parse(status.stdout.trim())).toEqual({
      action: 'reuse',
      cacheDir: cacheNodeModulesFor(workRoot, LOCK_BODY_A),
    });
  });
});

// Issue #620: the t1 `reuse` branch only owns the legacy node_modules symlink
// into the cache. A hard-link tree this CLI generated is recognised by its
// marker, so the CLI must plan its cache separately from t1's layout checks.
describe('worktree-deps CLI boundary contract', () => {
  it('reuses a legacy node_modules symlink into an existing cache', async () => {
    const workRoot = makeTempDir();
    const treeA = makeWorktree(workRoot, WORKTREE_A);
    const treeB = makeWorktree(workRoot, WORKTREE_B);
    const fakeNpm = createFakeNpm();

    expect((await runCli(treeA, [], fakeNpm.env)).code).toBe(0);
    const cacheDir = cacheNodeModulesFor(workRoot, LOCK_BODY_A);
    symlinkSync(cacheDir, join(treeB, 'node_modules'), 'dir');
    const linkIno = lstatSync(join(treeB, 'node_modules')).ino;

    const status = await runCli(treeB, ['--status'], fakeNpm.env);
    expect(status.code).toBe(0);
    expect(JSON.parse(status.stdout.trim())).toEqual({ action: 'reuse', cacheDir });

    const reused = await runCli(treeB, [], fakeNpm.env);
    expect(reused.code).toBe(0);
    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(1);
    const nodeModules = join(treeB, 'node_modules');
    expect(lstatSync(nodeModules).isSymbolicLink()).toBe(true);
    expect(lstatSync(nodeModules).ino).toBe(linkIno);
    expect(readlinkSync(nodeModules)).toBe(cacheDir);
  });

  it('plans install-cache for a marker tree whose cache is missing', async () => {
    const workRoot = makeTempDir();
    const tree = makeWorktree(workRoot, WORKTREE_A);
    const fakeNpm = createFakeNpm();

    expect((await runCli(tree, [], fakeNpm.env)).code).toBe(0);
    expect(readWorktreeMarker(join(tree, 'node_modules'))).toEqual({
      lockHash: hashLockfile(LOCK_BODY_A),
    });

    const cacheParent = cacheParentFor(workRoot, LOCK_BODY_A);
    rmSync(cacheParent, { recursive: true, force: true });
    const cacheDir = cacheNodeModulesFor(workRoot, LOCK_BODY_A);

    const status = await runCli(tree, ['--status'], fakeNpm.env);
    expect(status.code).toBe(0);
    expect(JSON.parse(status.stdout.trim())).toEqual({
      action: 'install-cache',
      cacheDir,
    });
    expect(existsSync(cacheParent)).toBe(false);
    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(1);

    const dryRun = await runCli(tree, ['--dry-run'], fakeNpm.env);
    expect(dryRun.code).toBe(0);
    const plan = JSON.parse(dryRun.stdout) as {
      action: string;
      cacheDir: string;
      reason: string;
    };
    expect(plan.action).toBe('install-cache');
    expect(plan.cacheDir).toBe(cacheDir);
    expect(plan.reason).toMatch(/missing or incomplete/);
  });

  it('refuses a real node_modules tree with an invalid marker', async () => {
    const workRoot = makeTempDir();
    const tree = makeWorktree(workRoot, WORKTREE_A);
    const fakeNpm = createFakeNpm();
    const nodeModules = join(tree, 'node_modules');
    mkdirSync(nodeModules, { recursive: true });
    writeFileSync(join(nodeModules, 'keep.txt'), 'keep me\n');

    const lockHash = hashLockfile(LOCK_BODY_A);
    const invalidMarkers = [
      { generator: 'scripts/other.mjs', version: 1, lockHash },
      { generator: WORKTREE_DEPS_GENERATOR, version: 2, lockHash },
      { generator: WORKTREE_DEPS_GENERATOR, version: 1, lockHash: 'not-a-lock-hash' },
    ];
    for (const marker of invalidMarkers) {
      writeFileSync(join(nodeModules, WORKTREE_DEPS_MARKER), `${JSON.stringify(marker)}\n`);

      const result = await runCli(tree, [], fakeNpm.env);
      expect(result.code).not.toBe(0);
      expect(result.stderr).toMatch(/refusing to replace/);
      expect(result.stderr).toMatch(/reclaim/);
      expect(lstatSync(nodeModules).isDirectory()).toBe(true);
      expect(readFileSync(join(nodeModules, 'keep.txt'), 'utf8')).toBe('keep me\n');
    }

    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(0);
    expect(existsSync(cacheParentFor(workRoot, LOCK_BODY_A))).toBe(false);
  });
});

describe('worktree-deps lock hash changes', () => {
  it('creates a new cache for a new lock hash and prunes the old one', async () => {
    const workRoot = makeTempDir();
    const tree = makeWorktree(workRoot, WORKTREE_A);
    const fakeNpm = createFakeNpm();

    expect((await runCli(tree, [], fakeNpm.env)).code).toBe(0);
    const oldCache = cacheParentFor(workRoot, LOCK_BODY_A);
    expect(existsSync(oldCache)).toBe(true);

    writeFileSync(join(tree, 'package-lock.json'), LOCK_BODY_B);
    const changed = await runCli(tree, [], fakeNpm.env);
    expect(changed.code).toBe(0);
    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(2);

    const newCache = cacheParentFor(workRoot, LOCK_BODY_B);
    expect(existsSync(newCache)).toBe(true);
    const newCacheFile = join(cacheNodeModulesFor(workRoot, LOCK_BODY_B), 'fake-pkg', 'index.js');
    const treeFile = join(tree, 'node_modules', 'fake-pkg', 'index.js');
    expect(statSync(treeFile).ino).toBe(statSync(newCacheFile).ino);
    const marker = JSON.parse(
      readFileSync(join(tree, 'node_modules', WORKTREE_DEPS_MARKER), 'utf8'),
    ) as { lockHash: string };
    expect(marker.lockHash).toBe(hashLockfile(LOCK_BODY_B));
    expect(readFileSync(join(tree, CAPTURE_LOCK_HASH_FILE), 'utf8')).toBe(
      `${hashLockfile(LOCK_BODY_B)}\n`,
    );

    const dryPrune = await runCli(tree, ['--prune', '--dry-run'], fakeNpm.env);
    expect(dryPrune.code).toBe(0);
    expect(dryPrune.stdout).toContain('would prune');
    expect(dryPrune.stdout).toContain(oldCache);
    expect(existsSync(oldCache)).toBe(true);

    const prune = await runCli(tree, ['--prune'], fakeNpm.env);
    expect(prune.code).toBe(0);
    expect(prune.stdout).toContain(oldCache);
    expect(existsSync(oldCache)).toBe(false);
    expect(existsSync(newCache)).toBe(true);
    expect(existsSync(join(tree, 'node_modules', 'fake-pkg', 'index.js'))).toBe(true);
  });

  it('keeps a cache that another generated worktree still references', async () => {
    const workRoot = makeTempDir();
    const treeA = makeWorktree(workRoot, WORKTREE_A);
    const treeB = makeWorktree(workRoot, WORKTREE_B);
    const fakeNpm = createFakeNpm();
    expect((await runCli(treeA, [], fakeNpm.env)).code).toBe(0);
    expect((await runCli(treeB, [], fakeNpm.env)).code).toBe(0);
    const oldCache = cacheParentFor(workRoot, LOCK_BODY_A);

    writeFileSync(join(treeA, 'package-lock.json'), LOCK_BODY_B);
    expect((await runCli(treeA, [], fakeNpm.env)).code).toBe(0);

    const kept = await runCli(treeA, ['--prune'], fakeNpm.env);
    expect(kept.code).toBe(0);
    expect(existsSync(oldCache)).toBe(true);

    writeFileSync(join(treeB, 'package-lock.json'), LOCK_BODY_B);
    expect((await runCli(treeB, [], fakeNpm.env)).code).toBe(0);
    const pruned = await runCli(treeB, ['--prune'], fakeNpm.env);
    expect(pruned.code).toBe(0);
    expect(existsSync(oldCache)).toBe(false);
  });
});

describe('worktree-deps refusal', () => {
  it('refuses an existing real node_modules and tells the caller to reclaim it', async () => {
    const workRoot = makeTempDir();
    const tree = makeWorktree(workRoot, WORKTREE_A);
    const fakeNpm = createFakeNpm();
    const nodeModules = join(tree, 'node_modules');
    mkdirSync(nodeModules, { recursive: true });
    writeFileSync(join(nodeModules, 'keep.txt'), 'keep me\n');

    const result = await runCli(tree, [], fakeNpm.env);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/refusing to replace/);
    expect(result.stderr).toMatch(/reclaim/);
    expect(readFileSync(join(nodeModules, 'keep.txt'), 'utf8')).toBe('keep me\n');
    expect(existsSync(join(nodeModules, WORKTREE_DEPS_MARKER))).toBe(false);
    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(0);
  });

  it('refuses a directory that is not a generated git worktree', async () => {
    const workRoot = makeTempDir();
    const tree = join(workRoot, 'plain-worktree');
    mkdirSync(tree, { recursive: true });
    writeFileSync(join(tree, '.git'), 'gitdir: /main/.git/worktrees/example\n');
    writeFileSync(join(tree, 'package.json'), '{"name":"plain"}\n');
    writeFileSync(join(tree, 'package-lock.json'), LOCK_BODY_A);
    const fakeNpm = createFakeNpm();

    const result = await runCli(tree, [], fakeNpm.env);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/not a generated worktree name/);
    expect(result.stderr).not.toMatch(/reclaim/);
    expect(existsSync(join(tree, 'node_modules'))).toBe(false);
    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(0);
  });

  it('does not let a copied marker bypass the generated-worktree guard', async () => {
    const workRoot = makeTempDir();
    const tree = join(workRoot, 'plain-worktree');
    mkdirSync(join(tree, 'node_modules'), { recursive: true });
    writeFileSync(join(tree, '.git'), 'gitdir: /main/.git/worktrees/example\n');
    writeFileSync(join(tree, 'package.json'), '{"name":"plain"}\n');
    writeFileSync(join(tree, 'package-lock.json'), LOCK_BODY_A);
    writeFileSync(
      join(tree, 'node_modules', WORKTREE_DEPS_MARKER),
      JSON.stringify({ generator: 'scripts/worktree-deps.mjs', version: 1, lockHash: hashLockfile(LOCK_BODY_A) }),
    );
    writeFileSync(join(tree, 'node_modules', 'keep.txt'), 'keep me\n');
    const fakeNpm = createFakeNpm();

    const result = await runCli(tree, [], fakeNpm.env);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/not a generated worktree name/);
    expect(result.stderr).not.toMatch(/reclaim/);
    expect(readFileSync(join(tree, 'node_modules', 'keep.txt'), 'utf8')).toBe('keep me\n');
    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(0);
  });

  it('refuses node_modules that is a symlink to another worktree', async () => {
    const workRoot = makeTempDir();
    const treeA = makeWorktree(workRoot, WORKTREE_A);
    const treeB = makeWorktree(workRoot, WORKTREE_B);
    const fakeNpm = createFakeNpm();
    expect((await runCli(treeA, [], fakeNpm.env)).code).toBe(0);
    symlinkSync(join(treeA, 'node_modules'), join(treeB, 'node_modules'), 'dir');

    const result = await runCli(treeB, [], fakeNpm.env);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/refusing to replace/);
    expect(result.stderr).toMatch(/reclaim/);
    expect(lstatSync(join(treeB, 'node_modules')).isSymbolicLink()).toBe(true);
    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(1);
  });
});

describe('worktree-deps locking and interruption', () => {
  it('serialises two concurrent runs and installs the cache once', async () => {
    const workRoot = makeTempDir();
    const treeA = makeWorktree(workRoot, WORKTREE_A);
    const treeB = makeWorktree(workRoot, WORKTREE_B);
    const fakeNpm = createFakeNpm();
    const slowEnv = { ...fakeNpm.env, FAKE_NPM_SLEEP_MS: '300' };

    const first = startCli(treeA, [], slowEnv);
    const second = startCli(treeB, [], slowEnv);
    const [firstResult, secondResult] = await Promise.all([first.result, second.result]);
    expect(firstResult.code).toBe(0);
    expect(secondResult.code).toBe(0);
    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(1);

    const fileA = join(treeA, 'node_modules', 'fake-pkg', 'index.js');
    const fileB = join(treeB, 'node_modules', 'fake-pkg', 'index.js');
    expect(statSync(fileA).ino).toBe(statSync(fileB).ino);
    expect(existsSync(join(workRoot, CACHE_DIRECTORY, '.lock'))).toBe(false);
    expect(existsSync(join(treeA, 'node_modules.tmp'))).toBe(false);
    expect(existsSync(join(treeB, 'node_modules.tmp'))).toBe(false);
  }, 15_000);

  it('cleans the temporary tree, the partial cache and the lock on SIGTERM', async () => {
    const workRoot = makeTempDir();
    const tree = makeWorktree(workRoot, WORKTREE_A);
    const fakeNpm = createFakeNpm();
    const { child, result } = startCli(tree, [], {
      ...fakeNpm.env,
      FAKE_NPM_SLEEP_MS: '30000',
    });

    await waitForLogLine(fakeNpm.logPath);
    child.kill('SIGTERM');
    const outcome = await result;
    expect(outcome.code).not.toBe(0);
    expect(existsSync(join(tree, 'node_modules'))).toBe(false);
    expect(existsSync(join(tree, 'node_modules.tmp'))).toBe(false);
    expect(existsSync(cacheParentFor(workRoot, LOCK_BODY_A))).toBe(false);
    expect(existsSync(join(workRoot, CACHE_DIRECTORY, '.lock'))).toBe(false);
  }, 15_000);

  it('removes stale temporary trees before linking', async () => {
    const workRoot = makeTempDir();
    const tree = makeWorktree(workRoot, WORKTREE_A);
    const fakeNpm = createFakeNpm();
    for (const name of ['node_modules.tmp', 'node_modules.stale-999999']) {
      mkdirSync(join(tree, name), { recursive: true });
      writeFileSync(join(tree, name, 'junk.txt'), 'junk\n');
    }

    const result = await runCli(tree, [], fakeNpm.env);
    expect(result.code).toBe(0);
    expect(existsSync(join(tree, 'node_modules.tmp'))).toBe(false);
    expect(existsSync(join(tree, 'node_modules.stale-999999'))).toBe(false);
    expect(existsSync(join(tree, 'node_modules', WORKTREE_DEPS_MARKER))).toBe(true);
  });

  it('rebuilds an unmarked cache entry instead of trusting it', async () => {
    const workRoot = makeTempDir();
    const tree = makeWorktree(workRoot, WORKTREE_A);
    const fakeNpm = createFakeNpm();
    const cacheParent = cacheParentFor(workRoot, LOCK_BODY_A);
    mkdirSync(join(cacheParent, 'node_modules', 'stale-pkg'), { recursive: true });
    writeFileSync(join(cacheParent, 'node_modules', 'stale-pkg', 'index.js'), 'stale\n');

    const result = await runCli(tree, [], fakeNpm.env);
    expect(result.code).toBe(0);
    expect(readNpmCalls(fakeNpm.logPath)).toHaveLength(1);
    expect(existsSync(join(cacheParent, 'node_modules', 'stale-pkg'))).toBe(false);
    const cacheFile = join(cacheNodeModulesFor(workRoot, LOCK_BODY_A), 'fake-pkg', 'index.js');
    expect(statSync(join(tree, 'node_modules', 'fake-pkg', 'index.js')).ino).toBe(
      statSync(cacheFile).ino,
    );
  });

  it('removes a partial cache when npm ci fails', async () => {
    const workRoot = makeTempDir();
    const tree = makeWorktree(workRoot, WORKTREE_A);
    const fakeNpm = createFakeNpm();

    const result = await runCli(tree, [], { ...fakeNpm.env, FAKE_NPM_FAIL: '1' });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/npm ci exited with code 1/);
    expect(existsSync(cacheParentFor(workRoot, LOCK_BODY_A))).toBe(false);
    expect(existsSync(join(tree, 'node_modules'))).toBe(false);
    expect(existsSync(join(workRoot, CACHE_DIRECTORY, '.lock'))).toBe(false);
  });
});
