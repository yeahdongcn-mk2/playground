import { describe, expect, it } from 'vitest';
import {
  CAPTURE_PLATFORM,
  PLAYWRIGHT_IMAGE_PIN,
  PLAYWRIGHT_IMAGE_REPOSITORY,
} from '../../scripts/lib/capture-env.mjs';
import {
  CONTAINER_WORKDIR,
  assertCallerIdentity,
  buildContainerArgs,
  pinnedImageReference,
} from '../../scripts/lib/container-run.mjs';

const REPO_ROOT = '/home/tester/work/plan-520-implement-0-485cfe324171';
const PINNED_IMAGE = `${PLAYWRIGHT_IMAGE_REPOSITORY}:${PLAYWRIGHT_IMAGE_PIN.tag}@${PLAYWRIGHT_IMAGE_PIN.digest}`;

/** The fixed prefix every generated docker argv must start with. */
const FIXED_PREFIX = [
  'run',
  '--rm',
  '--init',
  '--ipc',
  'host',
  '--platform',
  'linux/amd64',
  '--user',
  '1000:1000',
  '-v',
  `${REPO_ROOT}:/work`,
  '-w',
  '/work',
  '-e',
  'HOME=/tmp',
  '-e',
  'CI=true',
];

function build(overrides: Record<string, unknown> = {}) {
  return buildContainerArgs({
    repoRoot: REPO_ROOT,
    command: ['npm', 'ci', '--no-audit'],
    uid: 1000,
    gid: 1000,
    ...overrides,
  });
}

describe('pinnedImageReference', () => {
  it('names the repository, tag and digest of the capture pin', () => {
    expect(pinnedImageReference()).toBe(PINNED_IMAGE);
    expect(pinnedImageReference()).toBe(
      `${PLAYWRIGHT_IMAGE_REPOSITORY}:${PLAYWRIGHT_IMAGE_PIN.tag}@${PLAYWRIGHT_IMAGE_PIN.digest}`,
    );
    expect(pinnedImageReference()).toContain(PLAYWRIGHT_IMAGE_PIN.digest);
  });

  it('uses the fixed linux/amd64 capture platform', () => {
    expect(CAPTURE_PLATFORM).toBe('linux/amd64');
  });
});

describe('buildContainerArgs', () => {
  it('always emits the caller identity, worktree mount and fixed env', () => {
    const args = build();

    expect(args.slice(0, FIXED_PREFIX.length)).toEqual(FIXED_PREFIX);
    expect(args).toEqual([...FIXED_PREFIX, PINNED_IMAGE, 'npm', 'ci', '--no-audit']);
    expect(CONTAINER_WORKDIR).toBe('/work');
    expect(args).not.toContain('--privileged');
  });

  it('pins the exact image reference, never a mutable tag', () => {
    const args = build();
    const image = args[FIXED_PREFIX.length];

    expect(image).toBe(PINNED_IMAGE);
    expect(image).toMatch(/@sha256:[0-9a-f]{64}$/);
    expect(args).not.toContain(PLAYWRIGHT_IMAGE_PIN.tag);
  });

  it('rejects an image that is not the pin', () => {
    expect(() => build({ image: `${PLAYWRIGHT_IMAGE_REPOSITORY}:latest` })).toThrow(
      /pinned capture image/,
    );
    expect(() => build({ image: `${PINNED_IMAGE}-other` })).toThrow(
      /pinned capture image/,
    );
    expect(build({ image: PINNED_IMAGE })).toEqual(build());
  });

  it('inserts extra read-only mounts right after the worktree mount', () => {
    const args = build({
      mounts: [
        { source: '/host/repo/.git', target: '/host/repo/.git' },
        { source: '/host/cache', target: '/host/cache' },
      ],
    });
    const worktreeMountAt = args.indexOf(`${REPO_ROOT}:/work`);

    expect(worktreeMountAt).toBeGreaterThan(-1);
    expect(args.slice(worktreeMountAt, worktreeMountAt + 7)).toEqual([
      `${REPO_ROOT}:/work`,
      '-v',
      '/host/repo/.git:/host/repo/.git:ro',
      '-v',
      '/host/cache:/host/cache:ro',
      '-w',
      '/work',
    ]);
    expect(args.filter((arg) => arg.endsWith(':ro'))).toEqual([
      '/host/repo/.git:/host/repo/.git:ro',
      '/host/cache:/host/cache:ro',
    ]);
  });

  it('adds no extra mount by default, keeping the old argv byte-for-byte', () => {
    expect(build()).toEqual(build({ mounts: [] }));
    expect(build().filter((arg) => arg.endsWith(':ro'))).toEqual([]);
  });

  it('rejects malformed extra mounts', () => {
    expect(() => build({ mounts: null })).toThrow(/mounts must be an array/);
    expect(() => build({ mounts: [{ source: '/host/.git' }] })).toThrow(
      /mount target must be an absolute path/,
    );
    expect(() => build({ mounts: [{ source: 'repo/.git', target: '/host/.git' }] })).toThrow(
      /mount source must be an absolute path/,
    );
    expect(() => build({ mounts: [null] })).toThrow(/mount entries/);
  });

  it('appends extra env entries in sorted order before the image', () => {
    const args = build({ env: { ZED: 'z', ALPHA: 'a', EGL_PLATFORM: 'surfaceless' } });
    const envStart = FIXED_PREFIX.length;

    expect(args.slice(envStart, envStart + 6)).toEqual([
      '-e',
      'ALPHA=a',
      '-e',
      'EGL_PLATFORM=surfaceless',
      '-e',
      'ZED=z',
    ]);
    expect(args[envStart + 6]).toBe(PINNED_IMAGE);
    expect(args.slice(envStart + 7)).toEqual(['npm', 'ci', '--no-audit']);
  });

  it('refuses to override the fixed container environment', () => {
    expect(() => build({ env: { HOME: '/root' } })).toThrow(/"HOME"/);
    expect(() => build({ env: { CI: 'false' } })).toThrow(/"CI"/);
  });

  it('runs as the explicitly passed uid and gid', () => {
    const args = build({ uid: 1500, gid: 1600 });

    expect(args[args.indexOf('--user') + 1]).toBe('1500:1600');
    expect(() => assertCallerIdentity(args, { uid: 1500, gid: 1600 })).not.toThrow();
  });

  it('accepts uid 0 only when it is passed explicitly', () => {
    const rootArgs = build({ uid: 0, gid: 0 });

    expect(rootArgs[rootArgs.indexOf('--user') + 1]).toBe('0:0');
  });

  it('needs a non-empty command argv and a repo root', () => {
    expect(() => build({ command: [] })).toThrow(/command argv/);
    expect(() => build({ command: 'npm ci' })).toThrow(/command argv/);
    expect(() => build({ command: ['npm', 42] })).toThrow(/must be strings/);
    expect(() => build({ repoRoot: '' })).toThrow(/repoRoot/);
    expect(() => build({ uid: -1 })).toThrow(/uid/);
    expect(() => build({ gid: 1.5 })).toThrow(/gid/);
  });
});

describe('assertCallerIdentity', () => {
  it('accepts a non-root argv that runs as the caller', () => {
    expect(assertCallerIdentity(build(), { uid: 1000, gid: 1000 })).toBe(true);
  });

  it('rejects a root caller even when the argv also names root', () => {
    const rootArgs = build({ uid: 0, gid: 0 });

    expect(() => assertCallerIdentity(rootArgs, { uid: 0, gid: 0 })).toThrow(
      /root \(uid 0\)/,
    );
  });

  it('rejects an argv that runs as a different identity', () => {
    expect(() =>
      assertCallerIdentity(build({ uid: 1000, gid: 1000 }), { uid: 1001, gid: 1001 }),
    ).toThrow(/"1000:1000".*"1001:1001"/);
  });

  it('rejects an argv without --user and a malformed identity', () => {
    expect(() => assertCallerIdentity(['run', '--rm'], { uid: 1000, gid: 1000 })).toThrow(
      /no --user/,
    );
    expect(() => assertCallerIdentity(build(), { uid: -1, gid: 1000 })).toThrow(/uid/);
    expect(() => assertCallerIdentity(['run'], { uid: 1000, gid: 1000 })).toThrow(
      /no --user/,
    );
  });
});
