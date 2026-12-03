import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GENERATED_WORKTREE_PATTERN,
  WORKTREE_CACHE_DIRECTORY,
  worktreeDepsPlan,
} from '../../scripts/lib/worktree-deps.mjs';

const LOCK_HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const OTHER_HASH = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';
const WORKTREE_NAME = 'plan-520-implement-0-485cfe324171';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worktree-deps-'));
  tempDirs.push(dir);
  return dir;
}

function makeWorktree(workRoot: string, name = WORKTREE_NAME): string {
  const repoRoot = join(workRoot, name);
  mkdirSync(repoRoot, { recursive: true });
  writeFileSync(join(repoRoot, '.git'), 'gitdir: /main/.git/worktrees/example\n');
  return repoRoot;
}

function cachePath(workRoot: string, lockHash = LOCK_HASH): string {
  return join(workRoot, WORKTREE_CACHE_DIRECTORY, lockHash, 'node_modules');
}

function makeCache(workRoot: string, lockHash = LOCK_HASH): string {
  const cacheDir = cachePath(workRoot, lockHash);
  mkdirSync(cacheDir, { recursive: true });
  return cacheDir;
}

function isOutside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('generated worktree contract', () => {
  it('recognises the pipeline worktree names', () => {
    expect(GENERATED_WORKTREE_PATTERN.test(WORKTREE_NAME)).toBe(true);
    expect(GENERATED_WORKTREE_PATTERN.test('plan-520-t0')).toBe(false);
    expect(GENERATED_WORKTREE_PATTERN.test('Plan-520-implement-0-485cfe324171')).toBe(
      false,
    );
    expect(GENERATED_WORKTREE_PATTERN.test('plan-520-implement-0-485CFE324171')).toBe(
      false,
    );
  });
});

describe('worktreeDepsPlan layout', () => {
  it('puts the shared cache outside the worktree, keyed by lock hash', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot);

    const plan = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });

    expect(plan.action).toBe('install-cache');
    expect(plan.cacheDir).toBe(join(workRoot, '.node_modules-cache', LOCK_HASH, 'node_modules'));
    expect(plan.nodeModulesPath).toBe(join(repoRoot, 'node_modules'));
    expect(isOutside(repoRoot, plan.cacheDir)).toBe(true);
    expect(dirname(dirname(plan.cacheDir))).toBe(
      join(workRoot, WORKTREE_CACHE_DIRECTORY),
    );
    expect(plan.reason).toMatch(/missing/);
  });

  it('isolates caches by lock hash', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot);

    const first = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });
    const second = worktreeDepsPlan({ repoRoot, workRoot, lockHash: OTHER_HASH });

    expect(first.cacheDir).not.toBe(second.cacheDir);
    expect(first.cacheDir).toContain(join('.node_modules-cache', LOCK_HASH));
    expect(second.cacheDir).toContain(join('.node_modules-cache', OTHER_HASH));
    expect(first.nodeModulesPath).toBe(second.nodeModulesPath);
  });

  it('asks for a link when the cache already exists', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot);
    const cacheDir = makeCache(workRoot);

    const plan = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });

    expect(plan).toEqual({
      action: 'link',
      cacheDir,
      nodeModulesPath: join(repoRoot, 'node_modules'),
      reason: expect.stringMatching(/exists/),
    });
  });

  it('reuses a worktree that already links to this hash cache', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot);
    const cacheDir = makeCache(workRoot);
    symlinkSync(cacheDir, join(repoRoot, 'node_modules'), 'dir');

    const plan = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });

    expect(plan.action).toBe('reuse');
    expect(plan.cacheDir).toBe(cacheDir);
    expect(plan.reason).toMatch(/already links/);
  });

  it('asks for the cache install when node_modules links to a missing cache', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot);
    const cacheDir = cachePath(workRoot);
    symlinkSync(cacheDir, join(repoRoot, 'node_modules'), 'dir');

    const plan = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });

    expect(existsSync(cacheDir)).toBe(false);
    expect(plan.action).toBe('install-cache');
    expect(plan.cacheDir).toBe(cacheDir);
    expect(plan.nodeModulesPath).toBe(join(repoRoot, 'node_modules'));
    expect(plan.reason).toMatch(/cache is missing/);
  });
});

describe('worktreeDepsPlan refusal', () => {
  it('refuses a directory that is not a generated worktree name', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot, 'hand-made-worktree');

    const plan = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });

    expect(plan.action).toBe('refuse');
    expect(plan.reason).toMatch(/not a generated worktree name/);
    expect(plan.cacheDir).toBe(join(workRoot, '.node_modules-cache', LOCK_HASH, 'node_modules'));
    expect(plan.nodeModulesPath).toBe(join(repoRoot, 'node_modules'));
  });

  it('refuses a worktree without a .git file', () => {
    const workRoot = makeTempDir();
    const repoRoot = join(workRoot, WORKTREE_NAME);
    mkdirSync(repoRoot, { recursive: true });

    const plan = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });

    expect(plan.action).toBe('refuse');
    expect(plan.reason).toMatch(/generated git worktree/);
  });

  it('refuses a normal clone whose .git is a directory', () => {
    const workRoot = makeTempDir();
    const repoRoot = join(workRoot, WORKTREE_NAME);
    mkdirSync(join(repoRoot, '.git'), { recursive: true });

    const plan = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });

    expect(plan.action).toBe('refuse');
    expect(plan.reason).toMatch(/pointer file/);
  });

  it('refuses an existing node_modules that is not this cache', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot);
    mkdirSync(join(repoRoot, 'node_modules'), { recursive: true });

    const plan = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });

    expect(plan.action).toBe('refuse');
    expect(plan.reason).toMatch(/already exists/);
  });

  it('refuses the CLI marker hard-link tree for the current lock hash', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot);
    makeCache(workRoot);
    const nodeModulesPath = join(repoRoot, 'node_modules');
    mkdirSync(nodeModulesPath, { recursive: true });
    const markerPath = join(nodeModulesPath, '.worktree-deps.json');
    const marker = `${JSON.stringify({
      generator: 'scripts/worktree-deps.mjs',
      version: 1,
      lockHash: LOCK_HASH,
    })}\n`;
    writeFileSync(markerPath, marker);
    const linkedFilePath = join(nodeModulesPath, 'package.json');
    writeFileSync(linkedFilePath, '{ "name": "hard-linked-cache" }\n');

    const plan = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });

    // t1 must not read the marker: a real node_modules tree is refused even
    // when the marker matches the current lock hash and the cache exists.
    // Recognising the marker and its cache-ready sibling is the CLI's job.
    expect(plan.action).toBe('refuse');
    expect(plan.reason).toMatch(/already exists/);
    expect(plan.nodeModulesPath).toBe(nodeModulesPath);
    const stat = lstatSync(nodeModulesPath);
    expect(stat.isDirectory()).toBe(true);
    expect(stat.isSymbolicLink()).toBe(false);
    expect(readFileSync(markerPath, 'utf8')).toBe(marker);
    expect(readFileSync(linkedFilePath, 'utf8')).toBe('{ "name": "hard-linked-cache" }\n');
    expect(existsSync(cachePath(workRoot))).toBe(true);
  });

  it('refuses a node_modules symlink for a different lock hash', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot);
    const otherCache = makeCache(workRoot, OTHER_HASH);
    symlinkSync(otherCache, join(repoRoot, 'node_modules'), 'dir');

    const plan = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });

    expect(plan.action).toBe('refuse');
    expect(plan.reason).toMatch(/already exists/);
  });

  it('refuses a dangling node_modules symlink', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot);
    symlinkSync(
      join(workRoot, 'missing-cache'),
      join(repoRoot, 'node_modules'),
      'dir',
    );

    const plan = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });

    expect(plan.action).toBe('refuse');
    expect(plan.reason).toMatch(/already exists/);
  });

  it('refuses a cache path that exists but is not a directory', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot);
    const cacheDir = cachePath(workRoot);
    mkdirSync(dirname(cacheDir), { recursive: true });
    writeFileSync(cacheDir, 'not a directory\n');

    const plan = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });

    expect(plan.action).toBe('refuse');
    expect(plan.cacheDir).toBe(cacheDir);
    expect(plan.reason).toMatch(/not a directory/);
  });

  it('refuses a node_modules link to a cache path that is not a directory', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot);
    const cacheDir = cachePath(workRoot);
    mkdirSync(dirname(cacheDir), { recursive: true });
    writeFileSync(cacheDir, 'not a directory\n');
    symlinkSync(cacheDir, join(repoRoot, 'node_modules'), 'dir');

    const plan = worktreeDepsPlan({ repoRoot, workRoot, lockHash: LOCK_HASH });

    expect(plan.action).toBe('refuse');
    expect(plan.reason).toMatch(/not a directory/);
  });

  it('refuses a cache that would live inside the worktree', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot);

    const plan = worktreeDepsPlan({ repoRoot, workRoot: repoRoot, lockHash: LOCK_HASH });

    expect(plan.action).toBe('refuse');
    expect(plan.reason).toMatch(/outside/);
  });

  it('rejects an unsafe lock hash and missing paths', () => {
    const workRoot = makeTempDir();
    const repoRoot = makeWorktree(workRoot);

    expect(() =>
      worktreeDepsPlan({ repoRoot, workRoot, lockHash: '../escape' }),
    ).toThrow(/lockHash/);
    expect(() => worktreeDepsPlan({ repoRoot, workRoot, lockHash: '' })).toThrow(
      /lockHash/,
    );
    expect(() =>
      worktreeDepsPlan({ repoRoot: '', workRoot, lockHash: LOCK_HASH }),
    ).toThrow(/repoRoot/);
    expect(() =>
      worktreeDepsPlan({ repoRoot, workRoot: '', lockHash: LOCK_HASH }),
    ).toThrow(/workRoot/);
  });
});
