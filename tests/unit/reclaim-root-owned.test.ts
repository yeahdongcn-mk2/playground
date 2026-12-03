import type { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PLAYWRIGHT_IMAGE_PIN,
  PLAYWRIGHT_IMAGE_REPOSITORY,
} from '../../scripts/lib/capture-env.mjs';
import {
  ReclaimRootError,
  ReclaimToolError,
  assertReclaimableRoot,
  buildReclaimCommand,
  listRootOwned,
  main,
  parseReclaimArgs,
  reclaimRootOwned,
  runDockerContainer,
} from '../../scripts/reclaim-root-owned.mjs';

const PINNED_IMAGE = `${PLAYWRIGHT_IMAGE_REPOSITORY}:${PLAYWRIGHT_IMAGE_PIN.tag}@${PLAYWRIGHT_IMAGE_PIN.digest}`;
const GENERATED_WORKTREE_NAME = 'plan-520-implement-0-712d6954f073';
const EXPECTED_SCRIPT =
  "set -eu\nfind /work -user 0 -print0 | xargs -0 -r chown -R -- '1000:1000' || true";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

interface Workspace {
  dir: string;
  root: string;
  home: string;
  repo: string;
}

/** A work root with one generated worktree, plus a separate home and repo. */
function makeWorkspace(): Workspace {
  const dir = mkdtempSync(join(tmpdir(), 'reclaim-root-owned-'));
  tempDirs.push(dir);
  const root = join(dir, 'work');
  mkdirSync(join(root, GENERATED_WORKTREE_NAME, 'dist'), { recursive: true });
  const home = join(dir, 'home');
  mkdirSync(home, { recursive: true });
  const repo = join(dir, 'repo');
  mkdirSync(repo, { recursive: true });
  return { dir, root, home, repo };
}

function createFindStub(pages: string[][]) {
  const calls: string[] = [];
  let index = 0;
  const find = (root: string): string[] => {
    calls.push(root);
    const page = pages[index] ?? [];
    index += 1;
    return page;
  };
  return {
    find,
    calls,
    get callsCount() {
      return index;
    },
  };
}

function createContainerStub() {
  const calls: string[][] = [];
  const run = (args: readonly string[]): void => {
    calls.push([...args]);
  };
  return { run, calls };
}

function createLogger() {
  const lines: string[] = [];
  const errors: string[] = [];
  const logger = {
    log: (...args: unknown[]) => {
      lines.push(args.map((value) => String(value)).join(' '));
    },
    error: (...args: unknown[]) => {
      errors.push(args.map((value) => String(value)).join(' '));
    },
  };
  return { logger, lines, errors };
}

function dependenciesFor(workspace: Workspace) {
  return {
    home: workspace.home,
    repoRoot: workspace.repo,
    uid: 1000,
    gid: 1000,
  };
}

/** A spawnSync stub cast to the real (overloaded) signature. */
function spawnStub(
  stub: (command: string, args: readonly string[]) => {
    status?: number | null;
    stdout?: string;
    error?: Error;
  },
): typeof spawnSync {
  return stub as unknown as typeof spawnSync;
}

describe('parseReclaimArgs', () => {
  it('defaults the root to $HOME/dsh-3090/work and executes by default', () => {
    expect(parseReclaimArgs([], { env: { HOME: '/home/tester' } })).toEqual({
      root: '/home/tester/dsh-3090/work',
      dryRun: false,
    });
  });

  it('reads --root, --root=<path> and --dry-run', () => {
    expect(
      parseReclaimArgs(['--root', '/tmp/works', '--dry-run'], {
        env: { HOME: '/home/tester' },
      }),
    ).toEqual({ root: '/tmp/works', dryRun: true });
    expect(parseReclaimArgs(['--root=/tmp/works'])).toEqual({
      root: '/tmp/works',
      dryRun: false,
    });
  });

  it('rejects a missing root value and unknown arguments', () => {
    expect(() => parseReclaimArgs(['--root'])).toThrow(ReclaimRootError);
    expect(() => parseReclaimArgs(['--dry-run', '--bogus'])).toThrow(/Unknown argument/);
  });
});

describe('assertReclaimableRoot', () => {
  it('accepts an absolute root containing a generated worktree', () => {
    const workspace = makeWorkspace();

    expect(
      assertReclaimableRoot({
        root: workspace.root,
        home: workspace.home,
        repoRoot: workspace.repo,
      }),
    ).toBe(workspace.root);
  });

  it('refuses the filesystem root, the home directory and the repository root', () => {
    const workspace = makeWorkspace();

    expect(() => assertReclaimableRoot({ root: '/', home: workspace.home })).toThrow(
      /filesystem root/,
    );
    expect(() =>
      assertReclaimableRoot({ root: workspace.home, home: workspace.home }),
    ).toThrow(/home directory/);
    expect(() =>
      assertReclaimableRoot({
        root: workspace.repo,
        home: workspace.home,
        repoRoot: workspace.repo,
      }),
    ).toThrow(/repository root/);
  });

  it('refuses an ancestor of the home directory', () => {
    const workspace = makeWorkspace();

    expect(() =>
      assertReclaimableRoot({
        root: workspace.dir,
        home: workspace.home,
        repoRoot: workspace.repo,
      }),
    ).toThrow(/home directory/);
  });

  it('refuses a symlinked root and a path that resolves to the home directory', () => {
    const workspace = makeWorkspace();
    const linkedRoot = join(workspace.dir, 'linked-work');
    symlinkSync(workspace.root, linkedRoot);

    expect(() =>
      assertReclaimableRoot({ root: linkedRoot, home: workspace.home, repoRoot: workspace.repo }),
    ).toThrow(/symbolic link/);

    // A symlinked ancestor maps a textually unrelated root onto $HOME.
    const alias = join(workspace.dir, 'home-alias');
    symlinkSync(dirname(workspace.home), alias);
    const aliasedHome = join(alias, basename(workspace.home));

    expect(() =>
      assertReclaimableRoot({ root: aliasedHome, home: workspace.home, repoRoot: workspace.repo }),
    ).toThrow(/home directory/);
  });

  it('accepts a work root that contains the repository checkout', () => {
    const workspace = makeWorkspace();
    // The real layout: the script runs from a generated worktree below the
    // work root, so the reclaim root is an ancestor of the repository root.
    const repoInWorkRoot = join(workspace.root, GENERATED_WORKTREE_NAME);

    expect(
      assertReclaimableRoot({
        root: workspace.root,
        home: workspace.home,
        repoRoot: repoInWorkRoot,
      }),
    ).toBe(workspace.root);
  });

  it('refuses a relative, missing, file or plain non-worktree root', () => {
    const workspace = makeWorkspace();
    const plain = join(workspace.dir, 'plain');
    mkdirSync(join(plain, 'not-a-worktree'), { recursive: true });
    const fileRoot = join(workspace.dir, 'file-root');
    writeFileSync(fileRoot, 'not a directory');

    expect(() => assertReclaimableRoot({ root: 'relative/work' })).toThrow(/absolute/);
    expect(() =>
      assertReclaimableRoot({ root: '/srv', home: workspace.home, repoRoot: workspace.repo }),
    ).toThrow(/too broad/);
    expect(() =>
      assertReclaimableRoot({
        root: join(workspace.dir, 'missing'),
        home: workspace.home,
        repoRoot: workspace.repo,
      }),
    ).toThrow(/does not exist/);
    expect(() =>
      assertReclaimableRoot({ root: fileRoot, home: workspace.home, repoRoot: workspace.repo }),
    ).toThrow(/not a directory/);
    expect(() =>
      assertReclaimableRoot({ root: plain, home: workspace.home, repoRoot: workspace.repo }),
    ).toThrow(/no generated worktree/);
  });

  it('turns an unreadable root into a refused-root error', () => {
    const workspace = makeWorkspace();

    expect(() =>
      assertReclaimableRoot({
        root: workspace.root,
        home: workspace.home,
        repoRoot: workspace.repo,
        readdir: () => {
          throw new Error('EACCES: permission denied');
        },
      }),
    ).toThrow(/Cannot read the reclaim root/);
  });
});

describe('listRootOwned', () => {
  it('runs find <root> -user 0 -print0 on the host and splits NUL bytes', () => {
    const calls: { command: string; args: readonly string[] }[] = [];
    const spawnSync = spawnStub((command, args) => {
      calls.push({ command, args });
      return { status: 0, stdout: '/work/dist/a.js\0/work/test-results/b\0' };
    });

    expect(listRootOwned('/work', { spawnSync })).toEqual([
      '/work/dist/a.js',
      '/work/test-results/b',
    ]);
    expect(calls).toEqual([
      { command: 'find', args: ['/work', '-user', '0', '-print0'] },
    ]);
  });

  it('keeps a path that contains a newline and drops empty entries', () => {
    const spawnSync = spawnStub(() => ({
      status: 0,
      stdout: '/work/odd\nname\0\0/work/plain\0',
    }));

    expect(listRootOwned('/work', { spawnSync })).toEqual([
      '/work/odd\nname',
      '/work/plain',
    ]);
  });

  it('returns nothing when find reports no root-owned path', () => {
    expect(
      listRootOwned('/work', {
        spawnSync: spawnStub(() => ({ status: 0, stdout: '' })),
      }),
    ).toEqual([]);
  });

  it('turns a failed find into a tool error', () => {
    expect(() =>
      listRootOwned('/work', {
        spawnSync: spawnStub(() => ({ status: 2, stdout: '' })),
      }),
    ).toThrow(ReclaimToolError);
    expect(() =>
      listRootOwned('/work', {
        spawnSync: spawnStub(() => ({
          status: null,
          error: new Error('ENOENT: find missing'),
        })),
      }),
    ).toThrow(/find failed/);
  });
});

describe('buildReclaimCommand', () => {
  it('chowns only the paths reported by find, never the whole work root', () => {
    const command = buildReclaimCommand({ uid: 1000, gid: 1000 });

    expect(command).toEqual(['sh', '-c', EXPECTED_SCRIPT]);
    expect(EXPECTED_SCRIPT).toContain('find /work -user 0 -print0');
    expect(EXPECTED_SCRIPT).not.toContain('chown -R -- \'1000:1000\' /work');
  });

  it('rejects a malformed caller identity', () => {
    expect(() => buildReclaimCommand({ uid: -1, gid: 1000 })).toThrow(/uid/);
    expect(() => buildReclaimCommand({ uid: 1000, gid: 1.5 })).toThrow(/gid/);
  });
});

describe('runDockerContainer', () => {
  it('runs docker with the generated argv', () => {
    const calls: { command: string; args: readonly string[] }[] = [];
    const spawnSync = spawnStub((command, args) => {
      calls.push({ command, args });
      return { status: 0 };
    });

    expect(() => runDockerContainer(['run', '--rm'], { spawnSync })).not.toThrow();
    expect(calls).toEqual([{ command: 'docker', args: ['run', '--rm'] }]);
  });

  it('turns a docker failure or a missing docker into a tool error', () => {
    expect(() =>
      runDockerContainer(['run'], {
        spawnSync: spawnStub(() => ({ status: 125 })),
      }),
    ).toThrow(/exited with status 125/);
    expect(() =>
      runDockerContainer(['run'], {
        spawnSync: spawnStub(() => ({
          status: null,
          error: new Error('spawn docker ENOENT'),
        })),
      }),
    ).toThrow(/failed to start/);
  });
});

describe('reclaimRootOwned', () => {
  it('only reports and never starts docker in dry-run mode', () => {
    const workspace = makeWorkspace();
    const find = createFindStub([['/work/dist/a.js', '/work/test-results/b']]);
    const container = createContainerStub();
    const { logger, lines } = createLogger();

    const result = reclaimRootOwned({
      root: workspace.root,
      dryRun: true,
      ...dependenciesFor(workspace),
      findOwnedPaths: find.find,
      runContainer: container.run,
      logger,
    });

    expect(result.exitCode).toBe(0);
    expect(result.command).toBeNull();
    expect(result.before).toEqual(['/work/dist/a.js', '/work/test-results/b']);
    expect(find.callsCount).toBe(1);
    expect(container.calls).toEqual([]);
    expect(lines.join('\n')).toMatch(/before: 2 root-owned paths/);
  });

  it('does not start docker when there is nothing to reclaim', () => {
    const workspace = makeWorkspace();
    const find = createFindStub([[]]);
    const container = createContainerStub();
    const { logger, lines } = createLogger();

    const result = reclaimRootOwned({
      root: workspace.root,
      ...dependenciesFor(workspace),
      findOwnedPaths: find.find,
      runContainer: container.run,
      logger,
    });

    expect(result.exitCode).toBe(0);
    expect(result.command).toBeNull();
    expect(container.calls).toEqual([]);
    expect(find.callsCount).toBe(1);
    expect(lines.join('\n')).toMatch(/nothing to reclaim/);
  });

  it('starts the pinned image as root and chowns only the matched paths', () => {
    const workspace = makeWorkspace();
    const find = createFindStub([['/work/dist/a.js', '/work/test-results'], []]);
    const container = createContainerStub();
    const { logger, lines } = createLogger();

    const result = reclaimRootOwned({
      root: workspace.root,
      ...dependenciesFor(workspace),
      findOwnedPaths: find.find,
      runContainer: container.run,
      logger,
    });

    expect(result.exitCode).toBe(0);
    expect(result.after).toEqual([]);
    expect(find.callsCount).toBe(2);
    expect(container.calls).toHaveLength(1);
    const args = container.calls[0] ?? [];

    expect(args[args.indexOf('--user') + 1]).toBe('0:0');
    expect(args).toEqual(expect.arrayContaining(['-v', `${workspace.root}:/work`]));
    const imageIndex = args.indexOf(PINNED_IMAGE);
    expect(imageIndex).toBeGreaterThan(-1);
    expect(args[imageIndex + 1]).toBe('sh');
    expect(args[imageIndex + 2]).toBe('-c');
    expect(args[imageIndex + 3]).toBe(EXPECTED_SCRIPT);

    expect(lines.join('\n')).toMatch(/before: 2 root-owned paths/);
    expect(lines.join('\n')).toMatch(/after: 0 root-owned paths/);
  });

  it('exits non-zero when root-owned paths remain after the chown', () => {
    const workspace = makeWorkspace();
    const find = createFindStub([['/work/test-results/a'], ['/work/test-results/a']]);
    const container = createContainerStub();
    const { logger, errors } = createLogger();

    const result = reclaimRootOwned({
      root: workspace.root,
      ...dependenciesFor(workspace),
      findOwnedPaths: find.find,
      runContainer: container.run,
      logger,
    });

    expect(result.exitCode).toBe(1);
    expect(result.after).toEqual(['/work/test-results/a']);
    expect(find.callsCount).toBe(2);
    expect(errors.join('\n')).toMatch(/1 root-owned paths remain/);
  });
});

describe('main', () => {
  it('returns 2 and does nothing for a refused root', () => {
    const workspace = makeWorkspace();
    const find = createFindStub([[]]);
    const container = createContainerStub();
    const { logger, errors } = createLogger();
    const dependencies = {
      ...dependenciesFor(workspace),
      findOwnedPaths: find.find,
      runContainer: container.run,
      logger,
    };

    expect(main(['--root', '/'], dependencies)).toBe(2);
    expect(main(['--root', workspace.home], dependencies)).toBe(2);
    expect(main(['--root', workspace.repo], dependencies)).toBe(2);
    expect(main(['--root', 'relative/work'], dependencies)).toBe(2);
    expect(main(['--root', '/srv'], dependencies)).toBe(2);
    expect(main(['--bogus'], dependencies)).toBe(2);

    expect(find.callsCount).toBe(0);
    expect(container.calls).toEqual([]);
    expect(errors.join('\n')).toMatch(/Refusing to reclaim/);
    expect(errors.join('\n')).toMatch(/Unknown argument/);
  });

  it('uses $HOME/dsh-3090/work when --root is omitted', () => {
    const workspace = makeWorkspace();
    const defaultRoot = join(workspace.home, 'dsh-3090', 'work');
    mkdirSync(join(defaultRoot, GENERATED_WORKTREE_NAME), { recursive: true });
    const find = createFindStub([[]]);
    const container = createContainerStub();
    const { logger } = createLogger();

    expect(
      main([], {
        env: { HOME: workspace.home },
        home: workspace.home,
        repoRoot: workspace.repo,
        findOwnedPaths: find.find,
        runContainer: container.run,
        logger,
      }),
    ).toBe(0);
    expect(find.calls).toEqual([defaultRoot]);
    expect(container.calls).toEqual([]);
  });

  it('returns 0 for a dry run on a valid root and runs find once', () => {
    const workspace = makeWorkspace();
    const find = createFindStub([['/work/dist']]);
    const container = createContainerStub();
    const { logger } = createLogger();

    expect(
      main(['--root', workspace.root, '--dry-run'], {
        ...dependenciesFor(workspace),
        findOwnedPaths: find.find,
        runContainer: container.run,
        logger,
      }),
    ).toBe(0);
    expect(find.calls).toEqual([workspace.root]);
    expect(container.calls).toEqual([]);
  });
});
