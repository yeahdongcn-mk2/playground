import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { spawnSync as nodeSpawnSync } from 'node:child_process';
import type { SpawnSyncOptions, spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CAPTURE_EGL_ENV,
  CAPTURE_EGL_VARS,
  CAPTURE_PLATFORM,
  PLAYWRIGHT_IMAGE_PIN,
  PLAYWRIGHT_IMAGE_REPOSITORY,
  assertContainerCaptureEnvironment,
  resolveCaptureImage,
} from '../../scripts/lib/capture-env.mjs';
import { captureTargetLogSlug } from '../../scripts/lib/capture-script-target.mjs';
import { DEFAULT_PREVIEW_PORT as SHARED_DEFAULT_PREVIEW_PORT } from '../../scripts/lib/preview-port.mjs';
import {
  CAPTURE_IMAGE_BUILD_LABEL,
  CAPTURE_LOCK_HASH_FILE,
  buildDockerRunArgs,
  captureImageBuildInputFingerprint,
  captureTargets,
  ensureCaptureImage,
  ensureContainerDependencies,
  isNpmCaptureTarget,
  localCaptureImageName,
  parseCaptureScriptCommand,
  parseContainerCaptureArgs,
  preflightDocker,
  readPackageScripts,
  resolveCaptureTargets,
  runContainerCapture,
  type RunContainerCaptureOptions,
} from '../../scripts/run-container-capture.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CAPTURE_SCRIPT = 'evidence/plan-579-series-ui/capture-series.mjs';
const CAPTURE_SCRIPT_PORT = 4195;

/**
 * Timeouts for the declaration tests that spawn the real capture scripts.
 *
 * Every spawn imports Playwright from disk, which can take several seconds when
 * the host is busy (for example while parallel capture containers push the
 * 1-minute load average above 20). The per-spawn timeout stays below the
 * per-test timeout, so a genuinely hung declaration names the failing command
 * instead of surfacing as an opaque "Test timed out" failure.
 */
const DECLARATION_SPAWN_TIMEOUT_MS = 60_000;
const DECLARATION_TEST_TIMEOUT_MS = 90_000;
/** Upper bound on real spawns inside one declaration test, keeping it short. */
const DECLARATION_SHARD_SIZE = 6;
vi.setConfig({ testTimeout: DECLARATION_TEST_TIMEOUT_MS });
const SCRIPTS = readPackageScripts();

type DeclarationSpawnResult = ReturnType<typeof nodeSpawnSync>;

/**
 * Cache key for one real capture-script declaration: the script and its exact
 * argv (including the trailing `--print-capture-targets` flag).
 */
function declarationCacheKey(args: readonly string[]): string {
  return JSON.stringify(args);
}

/**
 * Wrap a `spawnSync` so an identical (script, argv) declaration is spawned at
 * most once, and give each real spawn an explicit timeout.
 *
 * A declaration is a pure function of the script and its argv, so caching by
 * that pair lets the declaration shards share one slow Playwright import.
 * Failed spawns are not cached: a broken declaration must surface on every
 * lookup instead of being masked by an earlier failure.
 */
function createMemoizedDeclarationSpawn(
  spawn: typeof spawnSync,
  { timeoutMs = DECLARATION_SPAWN_TIMEOUT_MS }: { timeoutMs?: number } = {},
): typeof spawnSync {
  const cache = new Map<string, DeclarationSpawnResult>();
  return ((
    command: string,
    args: readonly string[],
    options: SpawnSyncOptions = {},
  ) => {
    const key = declarationCacheKey(args);
    const cached = cache.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const result = spawn(command, args, { ...options, timeout: timeoutMs });
    if (result.error === undefined && result.status === 0) {
      cache.set(key, result);
    }
    return result;
  }) as unknown as typeof spawnSync;
}

/** Real declaration spawns shared by every declaration case in this file. */
const declarationSpawnSync = createMemoizedDeclarationSpawn(nodeSpawnSync);

/**
 * A real declaration spawn with the same timeout but no cache. Used where the
 * test must prove a fresh process sees the real environment (PREVIEW_PORT).
 */
const uncachedDeclarationSpawnSync = ((
  command: string,
  args: readonly string[],
  options: SpawnSyncOptions = {},
) =>
  nodeSpawnSync(command, args, {
    ...options,
    timeout: DECLARATION_SPAWN_TIMEOUT_MS,
  })) as unknown as typeof spawnSync;

/** One real-script declaration case: target + passthrough -> expected targets. */
interface DeclarationCase {
  target: string;
  passthrough: string[];
  expected: string[];
}

/** Split the original declaration cases into fixed, bounded spawn shards. */
function shardDeclarationCases(
  cases: readonly DeclarationCase[],
  size = DECLARATION_SHARD_SIZE,
): DeclarationCase[][] {
  const shards: DeclarationCase[][] = [];
  for (let index = 0; index < cases.length; index += size) {
    shards.push(cases.slice(index, index + size));
  }
  return shards;
}

/**
 * The `DEFAULT_PREVIEW_PORT` one capture script passes to its declaration.
 *
 * Five scripts redeclare the constant next to `SCRIPT_NAME`; the scores script
 * imports the shared default from `preview-port.mjs`.
 */
function previewPortInScript(script: string): number {
  const source = readFileSync(join(ROOT, script), 'utf8');
  const declared = /const DEFAULT_PREVIEW_PORT = (\d+);/.exec(source);
  return declared === null
    ? SHARED_DEFAULT_PREVIEW_PORT
    : Number(declared[1]);
}

type Env = Record<string, string | undefined>;

const CONTAINER_ENV: Env = {
  CAPTURE_CONTAINER: '1',
  CAPTURE_IMAGE_TAG: PLAYWRIGHT_IMAGE_PIN.tag,
  CAPTURE_IMAGE_DIGEST: PLAYWRIGHT_IMAGE_PIN.digest,
  CAPTURE_PLATFORM: CAPTURE_PLATFORM,
  CAPTURE_TARGET: 'webkit',
  CAPTURE_TARGET_DPR: '2',
  ...CAPTURE_EGL_ENV,
};

type FakeSpawnSyncResult = Partial<{
  error: Error & { code?: string };
  status: number | null;
  stdout: string;
  stderr: string;
}>;

function spawnSyncResult(result: FakeSpawnSyncResult = {}) {
  return {
    error: undefined,
    status: 0,
    stdout: '',
    stderr: '',
    ...result,
  };
}

function fakeSpawnSync(result: FakeSpawnSyncResult): typeof spawnSync {
  return (() => spawnSyncResult(result)) as unknown as typeof spawnSync;
}

/** True for the `docker image inspect --format {{.Os}}/{{.Architecture}}` call. */
function isPlatformInspect(args: readonly string[]): boolean {
  return (
    args[0] === 'image' &&
    args[1] === 'inspect' &&
    args[2] === '--format' &&
    args[3] === '{{.Os}}/{{.Architecture}}'
  );
}

/** Answer the platform inspect as the fixed amd64 image unless overridden. */
function dockerPlatformResult(platform = CAPTURE_PLATFORM): FakeSpawnSyncResult {
  return spawnSyncResult({ stdout: `${platform}\n` });
}

/**
 * Let the real capture scripts answer `--print-capture-targets` even when a
 * test uses a fake repository root for the Docker arguments; Docker commands
 * keep returning the supplied fake result. Real declarations go through the
 * shared memoized spawn, so they reuse the declaration tests' cache.
 */
function declarationAwareSpawnSync(
  dockerResult: FakeSpawnSyncResult = {},
): typeof spawnSync {
  return ((command: string, args: readonly string[]) => {
    if (command === process.execPath) {
      const [script, ...rest] = args;
      return declarationSpawnSync(process.execPath, [script!, ...rest], {
        cwd: ROOT,
        encoding: 'utf8',
      });
    }
    if (isPlatformInspect(args)) {
      return dockerPlatformResult();
    }
    return spawnSyncResult(dockerResult);
  }) as unknown as typeof spawnSync;
}

function fakeSpawn(
  onCall: (command: string, args: readonly string[]) => void = () => {},
): NonNullable<RunContainerCaptureOptions['spawn']> {
  return vi.fn((command: string, args: readonly string[]) => {
    onCall(command, args);
    const child = new EventEmitter();
    queueMicrotask(() => child.emit('exit', 0, null));
    return child;
  }) as unknown as NonNullable<RunContainerCaptureOptions['spawn']>;
}

/**
 * The preview port each capture script really declares, resolved once per
 * script; every container target of one script starts the same port. The
 * argument-independence of that declaration is pinned per target in
 * `tests/unit/capture-targets.test.ts`.
 */
function declaredPreviewPorts(): Map<string, number> {
  const ports = new Map<string, number>();
  for (const target of captureTargets(SCRIPTS)) {
    const { script } = parseCaptureScriptCommand(SCRIPTS[target]!, target);
    if (!ports.has(script)) {
      ports.set(
        script,
        resolveCaptureTargets(target, [], {
          scripts: SCRIPTS,
          spawnSync: declarationSpawnSync,
        }).previewPort,
      );
    }
  }
  return ports;
}

/**
 * Answer the target-script declaration from the supplied ports instead of
 * spawning the real scripts; Docker calls keep returning success. The target
 * list is a valid fixed one because these assertions only cover the port.
 */
function declaredPortSpawnSync(
  previewPortForScript: ReadonlyMap<string, number>,
): typeof spawnSync {
  return ((command: string, args: readonly string[]) => {
    if (command === process.execPath) {
      const [script] = args;
      const previewPort = previewPortForScript.get(String(script));
      if (previewPort === undefined) {
        throw new Error(
          `unexpected declaration request for ${String(script)}`,
        );
      }
      return spawnSyncResult({
        stdout: JSON.stringify({ script, targets: ['webkit'], previewPort }),
      });
    }
    if (isPlatformInspect(args)) {
      return dockerPlatformResult();
    }
    return spawnSyncResult();
  }) as unknown as typeof spawnSync;
}

function envArgsOf(args: readonly string[]): string[] {
  return args.flatMap((arg, index) => (arg === '--env' ? [args[index + 1] ?? ''] : []));
}

const HOST_SCRIPTS = JSON.stringify({
  scripts: {
    'screenshots:webkit': 'node scripts/capture-screenshots.mjs --webkit',
    'screenshots:2048:before': 'node scripts/capture-2048-screenshots.mjs --before',
    'screenshots:breakout:before': 'node scripts/capture-breakout-screenshots.mjs --before',
  },
});
const HOST_LOCKFILE = JSON.stringify({
  packages: { 'node_modules/@playwright/test': { version: '1.64.1' } },
});
const PINNED_FROM = `FROM ${PLAYWRIGHT_IMAGE_REPOSITORY}:${PLAYWRIGHT_IMAGE_PIN.tag}@${PLAYWRIGHT_IMAGE_PIN.digest}`;
const PINNED_DOCKERFILE = `${PINNED_FROM}\nENV EGL_PLATFORM=surfaceless\n`;

function fakeHostReadFile(path: string): string {
  if (path.endsWith('package-lock.json')) {
    return HOST_LOCKFILE;
  }
  if (path.endsWith('package.json')) {
    return HOST_SCRIPTS;
  }
  if (path.endsWith('docker/capture/Dockerfile')) {
    return PINNED_DOCKERFILE;
  }
  throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
}

/** Host readFile that serves the real screenshot scripts for contract loops. */
function fullScriptsHostReadFile(): (path: string) => string {
  const scripts = JSON.stringify({ scripts: SCRIPTS });
  return (path: string): string => {
    if (path.endsWith('package.json')) {
      return scripts;
    }
    return fakeHostReadFile(path);
  };
}

interface FakeDockerRunChild extends EventEmitter {
  stdout: PassThrough;
  stderr: PassThrough;
}

function fakeDockerRunChild(): FakeDockerRunChild {
  const child = new EventEmitter() as FakeDockerRunChild;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  return child;
}

describe('container capture target whitelist', () => {
  it('accepts the screenshot npm scripts and rejects the entry itself', () => {
    const targets = captureTargets(SCRIPTS);
    expect(targets).toContain('screenshots');
    expect(targets).toContain('screenshots:webkit');
    expect(targets).toContain('screenshots:minesweeper:webkit-narrow');
    expect(targets).not.toContain('screenshots:container');
    expect(targets).not.toContain('screenshots:baseline');
  });

  it('parses the target and passes later arguments through', () => {
    expect(
      parseContainerCaptureArgs(
        ['screenshots:webkit', '--allow-historical-overwrite'],
        { scripts: SCRIPTS },
      ),
    ).toEqual({
      target: 'screenshots:webkit',
      passthrough: ['--allow-historical-overwrite'],
    });
  });

  it('reports a missing or unknown target with the available targets', () => {
    expect(() => parseContainerCaptureArgs([], { scripts: SCRIPTS })).toThrow(
      /Usage: npm run screenshots:container -- <target>/,
    );
    expect(() =>
      parseContainerCaptureArgs(['screenshots:unknown'], { scripts: SCRIPTS }),
    ).toThrow(/Unknown container capture target "screenshots:unknown".*screenshots:webkit/);
    expect(() =>
      parseContainerCaptureArgs(['not-a-target'], { scripts: SCRIPTS }),
    ).toThrow(/Unknown container capture target "not-a-target".*screenshots:webkit/);
  });

  it('distinguishes npm targets from capture script paths', () => {
    expect(isNpmCaptureTarget('screenshots:webkit', { scripts: SCRIPTS })).toBe(true);
    expect(isNpmCaptureTarget(CAPTURE_SCRIPT, { scripts: SCRIPTS })).toBe(false);
  });

  it('accepts a repository-relative capture script path and normalizes it', () => {
    expect(
      parseContainerCaptureArgs(
        [`./evidence//plan-579-series-ui/./capture-series.mjs`, '--before'],
        { scripts: SCRIPTS, repoRoot: ROOT },
      ),
    ).toEqual({ target: CAPTURE_SCRIPT, passthrough: ['--before'] });
  });

  it('rejects invalid capture script paths with readable reasons', () => {
    const cases: Array<[string, RegExp]> = [
      [`/repo/${CAPTURE_SCRIPT}`, /absolute path; use a repository-relative path/],
      ['C:\\repo\\capture.mjs', /Windows drive path/],
      ['evidence\\plan-579-series-ui\\capture-series.mjs', /backslashes/],
      ['file:///evidence/capture.mjs', /":" \(URL scheme\)/],
      ['../outside.mjs', /"\.\." segment.*escape the repository/],
      [
        'evidence/plan-579-series-ui/missing.mjs',
        /Capture script not found: "evidence\/plan-579-series-ui\/missing\.mjs"/,
      ],
    ];

    for (const [value, expected] of cases) {
      expect(
        () => parseContainerCaptureArgs([value], { scripts: SCRIPTS, repoRoot: ROOT }),
        value,
      ).toThrow(expected);
    }
  });
});

describe('container capture declaration spawn cache', () => {
  it('spawns once per (script, argv) and gives each real spawn the declaration timeout', () => {
    const calls: string[][] = [];
    let lastOptions: SpawnSyncOptions | undefined;
    const fakeSpawn = ((
      command: string,
      args: readonly string[],
      options: SpawnSyncOptions,
    ) => {
      calls.push([command, ...args]);
      lastOptions = options;
      return spawnSyncResult({ stdout: '{"script":"scripts/a.mjs"}' });
    }) as unknown as typeof spawnSync;

    const memoized = createMemoizedDeclarationSpawn(fakeSpawn);
    const args = ['scripts/a.mjs', '--print-capture-targets'];
    const first = memoized(process.execPath, args, { encoding: 'utf8' });
    const second = memoized(process.execPath, args, { encoding: 'utf8' });

    expect(calls).toHaveLength(1);
    expect(second).toBe(first);
    expect(lastOptions?.timeout).toBe(DECLARATION_SPAWN_TIMEOUT_MS);

    // A different argv is a different declaration and still spawns.
    memoized(
      process.execPath,
      ['scripts/a.mjs', '--other', '--print-capture-targets'],
      { encoding: 'utf8' },
    );
    expect(calls).toHaveLength(2);
  });

  it('does not cache a failed declaration spawn', () => {
    const calls: string[][] = [];
    const fakeSpawn = ((command: string, args: readonly string[]) => {
      calls.push([command, ...args]);
      return spawnSyncResult({ status: 2, stderr: 'boom' });
    }) as unknown as typeof spawnSync;
    const memoized = createMemoizedDeclarationSpawn(fakeSpawn);
    const args = ['scripts/a.mjs', '--print-capture-targets'];

    memoized(process.execPath, args, { encoding: 'utf8' });
    memoized(process.execPath, args, { encoding: 'utf8' });

    // A broken declaration must surface on every lookup, not be hidden by the
    // cache after its first failure.
    expect(calls).toHaveLength(2);
  });
});

describe('container capture target declaration', () => {
  // The original declaration coverage, kept as data so the fixed spawn shards
  // and the partition contract share one source of truth.
  const MAP_DECLARATION_CASES: DeclarationCase[] = [
    { target: 'screenshots:webkit', passthrough: [], expected: ['webkit'] },
    {
      target: 'screenshots:minesweeper:webkit-narrow',
      passthrough: [],
      expected: ['webkit'],
    },
    { target: 'screenshots:snake:webkit', passthrough: [], expected: ['webkit'] },
    {
      target: 'screenshots',
      passthrough: [],
      expected: ['desktop', 'mobile'],
    },
    // The shared hub capture moved to the generic script, so the After run no
    // longer creates a 390x844 `mobile` context.
    {
      target: 'screenshots:minesweeper',
      passthrough: [],
      expected: ['desktop', 'mobile-touch'],
    },
    {
      target: 'screenshots:minesweeper:scores',
      passthrough: [],
      expected: ['desktop', 'mobile'],
    },
    // The Before variants capture the same desktop + phone pair.
    {
      target: 'screenshots:2048:before',
      passthrough: [],
      expected: ['desktop', 'mobile'],
    },
    {
      target: 'screenshots:breakout:before',
      passthrough: [],
      expected: ['desktop', 'mobile'],
    },
    {
      target: 'screenshots:minesweeper:scores-before',
      passthrough: [],
      expected: ['desktop', 'mobile'],
    },
    {
      target: 'screenshots:minesweeper:scores-clear',
      passthrough: [],
      expected: ['desktop', 'mobile'],
    },
    // These modes only create Chromium phone contexts, so a run captured them
    // at DPR 2 and never wrote a desktop image.
    {
      target: 'screenshots:minesweeper:narrow',
      passthrough: [],
      expected: ['mobile'],
    },
    {
      target: 'screenshots:minesweeper:min-before',
      passthrough: [],
      expected: ['mobile'],
    },
    {
      target: 'screenshots:minesweeper:short',
      passthrough: [],
      expected: ['mobile'],
    },
    {
      target: 'screenshots:minesweeper:large',
      passthrough: [],
      expected: ['mobile'],
    },
    // The touch-before mode creates the Pixel 7 context at its fractional DPR
    // and no desktop / DPR-2 phone context.
    {
      target: 'screenshots:minesweeper:touch-before',
      passthrough: [],
      expected: ['mobile-touch'],
    },
  ];

  /** Every phone-only minesweeper flag the container entry can forward. */
  const MINESWEEPER_PHONE_FLAGS = [
    '--narrow',
    '--narrow-before',
    '--min',
    '--min-before',
    '--restart',
    '--restart-before',
    '--short',
    '--short-before',
    '--large',
    '--large-before',
  ] as const;

  /**
   * The passthrough combinations the container entry folds into the real
   * script declaration. Kept as data so every fixed shard below stays within
   * DECLARATION_SHARD_SIZE real spawns.
   */
  const FOLD_DECLARATION_CASES: DeclarationCase[] = [
    { target: 'screenshots', passthrough: ['--webkit'], expected: ['webkit'] },
    {
      target: 'screenshots:minesweeper',
      passthrough: ['--webkit'],
      expected: ['webkit'],
    },
    {
      target: 'screenshots:2048',
      passthrough: ['--webkit'],
      expected: ['webkit'],
    },
    {
      target: 'screenshots',
      passthrough: ['--webkit-narrow'],
      expected: ['webkit'],
    },
    {
      target: 'screenshots',
      passthrough: ['--webkit-narrow-before'],
      expected: ['webkit'],
    },
    // WebKit wins over the Chromium-only phone modes.
    {
      target: 'screenshots:minesweeper',
      passthrough: ['--touch-before', '--webkit'],
      expected: ['webkit'],
    },
    ...MINESWEEPER_PHONE_FLAGS.map((flag) => ({
      target: 'screenshots:minesweeper',
      passthrough: [flag],
      expected: ['mobile'],
    })),
    {
      target: 'screenshots:minesweeper',
      passthrough: ['--touch-before'],
      expected: ['mobile-touch'],
    },
    // The script's MODE resolution prefers the narrow-family modes, so a
    // combined invocation still records the DPR-2 mobile target.
    {
      target: 'screenshots:minesweeper',
      passthrough: ['--narrow', '--touch-before'],
      expected: ['mobile'],
    },
    // The touch-before script's built-in flag does not override a
    // narrow-family flag passed through by the container entry.
    {
      target: 'screenshots:minesweeper:touch-before',
      passthrough: ['--narrow'],
      expected: ['mobile'],
    },
    // The script's own npm arguments are part of the declaration.
    {
      target: 'screenshots:minesweeper:webkit-before',
      passthrough: [],
      expected: ['webkit'],
    },
    {
      target: 'screenshots:minesweeper:webkit-before',
      passthrough: ['--touch-before'],
      expected: ['webkit'],
    },
    // Other scripts ignore those flags, so their declared targets stay unchanged.
    {
      target: 'screenshots:2048',
      passthrough: ['--touch-before'],
      expected: ['desktop', 'mobile'],
    },
    {
      target: 'screenshots',
      passthrough: ['--narrow'],
      expected: ['desktop', 'mobile'],
    },
    {
      target: 'screenshots:minesweeper:scores',
      passthrough: ['--touch-before'],
      expected: ['desktop', 'mobile'],
    },
    // These flags never change the target set.
    {
      target: 'screenshots:2048',
      passthrough: ['--before', '--allow-historical-overwrite'],
      expected: ['desktop', 'mobile'],
    },
    {
      target: 'screenshots:minesweeper:scores',
      passthrough: ['--clear'],
      expected: ['desktop', 'mobile'],
    },
  ];

  const MAP_DECLARATION_SHARDS = shardDeclarationCases(MAP_DECLARATION_CASES);
  const FOLD_DECLARATION_SHARDS = shardDeclarationCases(FOLD_DECLARATION_CASES);

  function declarationCaseKey(entry: DeclarationCase): string {
    return JSON.stringify([entry.target, entry.passthrough]);
  }

  /** Readable label for one case in a shard test name. */
  function declarationCaseLabel(entry: DeclarationCase): string {
    return entry.passthrough.length === 0
      ? entry.target
      : `${entry.target} ${entry.passthrough.join(' ')}`;
  }

  function expectDeclared(
    target: string,
    passthrough: string[],
    expected: string[],
  ): void {
    expect(
      resolveCaptureTargets(target, passthrough, {
        scripts: SCRIPTS,
        spawnSync: declarationSpawnSync,
      }).targets,
    ).toEqual(expected);
  }

  it('partitions every declaration case into bounded, unique spawn shards', () => {
    // Pin the original coverage so a refactor cannot silently drop cases while
    // the partition below still "passes": 15 after-run targets plus the 26
    // passthrough combinations the fold test used to assert inline.
    expect(MAP_DECLARATION_CASES).toHaveLength(15);
    expect(FOLD_DECLARATION_CASES).toHaveLength(26);
    // Fixed shard shapes: 15 targets -> 6/6/3; 26 fold cases -> 6/6/6/6/2.
    expect(MAP_DECLARATION_SHARDS.map((shard) => shard.length)).toEqual([
      6, 6, 3,
    ]);
    expect(FOLD_DECLARATION_SHARDS.map((shard) => shard.length)).toEqual([
      6, 6, 6, 6, 2,
    ]);
    const shards = [...MAP_DECLARATION_SHARDS, ...FOLD_DECLARATION_SHARDS];
    const original = [...MAP_DECLARATION_CASES, ...FOLD_DECLARATION_CASES];
    const shardedKeys = shards.flatMap((shard) =>
      shard.map((entry) => declarationCaseKey(entry)),
    );
    const originalKeys = original.map((entry) => declarationCaseKey(entry));
    // Each original (target, passthrough) case appears exactly once: same
    // order, same length, and no duplicates from overlapping shards.
    expect(shardedKeys).toEqual(originalKeys);
    expect(new Set(shardedKeys).size).toBe(originalKeys.length);
    for (const shard of shards) {
      expect(shard.length).toBeGreaterThan(0);
      expect(shard.length).toBeLessThanOrEqual(DECLARATION_SHARD_SIZE);
    }
  });

  for (const [index, shard] of MAP_DECLARATION_SHARDS.entries()) {
    const first = shard[0]!;
    const last = shard.at(-1)!;
    it(
      `maps screenshot targets ${first.target} through ${last.target} ` +
        `(shard ${index + 1}/${MAP_DECLARATION_SHARDS.length}) ` +
        'to the targets they actually record',
      { timeout: DECLARATION_TEST_TIMEOUT_MS },
      () => {
        for (const entry of shard) {
          expectDeclared(entry.target, entry.passthrough, entry.expected);
        }
      },
    );
  }

  for (const [index, shard] of FOLD_DECLARATION_SHARDS.entries()) {
    const first = shard[0]!;
    const last = shard.at(-1)!;
    it(
      'folds passthrough flags into the declaration the script prints ' +
        `(shard ${index + 1}/${FOLD_DECLARATION_SHARDS.length}: ` +
        `${declarationCaseLabel(first)} through ${declarationCaseLabel(last)})`,
      { timeout: DECLARATION_TEST_TIMEOUT_MS },
      () => {
        for (const entry of shard) {
          expectDeclared(entry.target, entry.passthrough, entry.expected);
        }
      },
    );
  }

  it('parses the node invocation out of npm screenshot commands', () => {
    expect(parseCaptureScriptCommand('node scripts/capture-screenshots.mjs')).toEqual({
      script: 'scripts/capture-screenshots.mjs',
      args: [],
    });
    expect(
      parseCaptureScriptCommand(
        'npm run build && node scripts/capture-2048-screenshots.mjs --before',
      ),
    ).toEqual({
      script: 'scripts/capture-2048-screenshots.mjs',
      args: ['--before'],
    });
    expect(
      parseCaptureScriptCommand(
        'node scripts/capture-minesweeper-screenshots.mjs --webkit --touch-before',
      ),
    ).toEqual({
      script: 'scripts/capture-minesweeper-screenshots.mjs',
      args: ['--webkit', '--touch-before'],
    });
    expect(() => parseCaptureScriptCommand('echo nope', 'screenshots:bad')).toThrow(
      /does not invoke a node capture script/,
    );
  });

  it('runs the npm script args plus passthrough, then --print-capture-targets', () => {
    const calls: string[][] = [];
    const declarationSpawnSync = ((
      command: string,
      args: readonly string[],
    ) => {
      calls.push([command, ...args]);
      return spawnSyncResult({
        stdout: JSON.stringify({
          script: args[0],
          targets: ['webkit'],
          previewPort: 4183,
        }),
      });
    }) as unknown as typeof spawnSync;

    expect(
      resolveCaptureTargets('screenshots:2048:before', ['--webkit'], {
        scripts: SCRIPTS,
        spawnSync: declarationSpawnSync,
        repoRoot: '/repo',
      }),
    ).toEqual({
      script: 'scripts/capture-2048-screenshots.mjs',
      targets: ['webkit'],
      previewPort: 4183,
    });
    expect(calls).toEqual([
      [
        process.execPath,
        'scripts/capture-2048-screenshots.mjs',
        '--before',
        '--webkit',
        '--print-capture-targets',
      ],
    ]);
  });

  it('fails readably when the target command has no node script', () => {
    expect(() =>
      resolveCaptureTargets('screenshots:bad', [], {
        scripts: { 'screenshots:bad': 'echo nope' },
        repoRoot: '/repo',
      }),
    ).toThrow(/Cannot resolve capture targets for "screenshots:bad".*node capture script/);
  });

  it('fails readably when the declaration process cannot start', () => {
    expect(() =>
      resolveCaptureTargets('screenshots:webkit', [], {
        scripts: SCRIPTS,
        spawnSync: fakeSpawnSync({
          error: Object.assign(new Error('spawn node ENOENT'), { code: 'ENOENT' }),
          status: null,
        }),
        repoRoot: '/repo',
      }),
    ).toThrow(/Cannot resolve capture targets for "screenshots:webkit".*ENOENT/);
  });

  it('fails readably when the declaration exits non-zero', () => {
    expect(() =>
      resolveCaptureTargets('screenshots:webkit', [], {
        scripts: SCRIPTS,
        spawnSync: fakeSpawnSync({ status: 2, stderr: 'boom' }),
        repoRoot: '/repo',
      }),
    ).toThrow(/exited with code 2: boom/);
  });

  it('fails readably when the declaration is not one JSON object', () => {
    expect(() =>
      resolveCaptureTargets('screenshots:webkit', [], {
        scripts: SCRIPTS,
        spawnSync: fakeSpawnSync({ status: 0, stdout: 'not json' }),
        repoRoot: '/repo',
      }),
    ).toThrow(/did not print one JSON capture-target declaration \(not json\)/);
  });

  it('fails readably when the declaration is empty or names another script', () => {
    const script = 'scripts/capture-screenshots.mjs';
    expect(() =>
      resolveCaptureTargets('screenshots:webkit', [], {
        scripts: SCRIPTS,
        spawnSync: fakeSpawnSync({
          status: 0,
          stdout: JSON.stringify({ script, targets: [], previewPort: 4174 }),
        }),
        repoRoot: '/repo',
      }),
    ).toThrow(/declared no capture targets/);
    expect(() =>
      resolveCaptureTargets('screenshots:webkit', [], {
        scripts: SCRIPTS,
        spawnSync: fakeSpawnSync({
          status: 0,
          stdout: JSON.stringify({
            script: 'scripts/other.mjs',
            targets: ['webkit'],
            previewPort: 4174,
          }),
        }),
        repoRoot: '/repo',
      }),
    ).toThrow(/declaration names script "scripts\/other.mjs"/);
  });

  it('fails readably when the declaration names an unknown target', () => {
    expect(() =>
      resolveCaptureTargets('screenshots:webkit', [], {
        scripts: SCRIPTS,
        spawnSync: fakeSpawnSync({
          status: 0,
          stdout: JSON.stringify({
            script: 'scripts/capture-screenshots.mjs',
            targets: ['tablet'],
            previewPort: 4174,
          }),
        }),
        repoRoot: '/repo',
      }),
    ).toThrow(/Unknown capture target "tablet"/);
  });

  it('returns the previewPort declared by each of the six capture scripts', () => {
    const cases = [
      ['screenshots', 'scripts/capture-screenshots.mjs', 4174],
      ['screenshots:snake', 'scripts/capture-snake-screenshots.mjs', 5188],
      ['screenshots:2048', 'scripts/capture-2048-screenshots.mjs', 4183],
      ['screenshots:breakout', 'scripts/capture-breakout-screenshots.mjs', 4185],
      ['screenshots:minesweeper', 'scripts/capture-minesweeper-screenshots.mjs', 4186],
      [
        'screenshots:minesweeper:scores',
        'scripts/capture-minesweeper-scores-screenshots.mjs',
        4192,
      ],
    ] as const;

    for (const [target, script, previewPort] of cases) {
      const resolved = resolveCaptureTargets(target, [], {
        scripts: SCRIPTS,
        spawnSync: declarationSpawnSync,
      });
      expect(resolved.script, target).toBe(script);
      expect(resolved.previewPort, target).toBe(previewPort);
      // The resolver reports the script's own DEFAULT_PREVIEW_PORT constant.
      expect(resolved.previewPort, script).toBe(previewPortInScript(script));
    }
  });

  it('fails readably when the declared previewPort is missing or invalid', () => {
    const script = 'scripts/capture-screenshots.mjs';
    const cases: Array<[string, unknown, RegExp]> = [
      ['missing', undefined, /declared no previewPort/],
      ['empty', '', /declared no previewPort/],
      ['blank', '   ', /declared no previewPort/],
      ['non-integer', '4174.5', /invalid previewPort "4174\.5"/],
      ['zero', 0, /invalid previewPort 0.*between 1 and 65535/],
      ['out of range', 65536, /invalid previewPort 65536.*between 1 and 65535/],
    ];

    for (const [label, previewPort, expected] of cases) {
      const declaration =
        previewPort === undefined
          ? { script, targets: ['webkit'] }
          : { script, targets: ['webkit'], previewPort };
      let message = '';
      try {
        resolveCaptureTargets('screenshots:webkit', [], {
          scripts: SCRIPTS,
          spawnSync: fakeSpawnSync({
            status: 0,
            stdout: JSON.stringify(declaration),
          }),
          repoRoot: '/repo',
        });
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message, label).toMatch(expected);
      // The failure names both the npm target and the declaring script path.
      expect(message, label).toContain(
        'Cannot resolve capture targets for "screenshots:webkit": "scripts/capture-screenshots.mjs"',
      );
    }
  });

  it('derives the preview port from the script declaration, not a hand-written table', () => {
    const source = readFileSync(
      join(ROOT, 'scripts', 'run-container-capture.mjs'),
      'utf8',
    );
    expect(source).not.toContain('PREVIEW_PORT_FALLBACKS');
    // No target-name / port mapping table may come back under another name,
    // including one that reuses the scripts' historical default ports.
    expect(source).not.toMatch(/\[\s*\/\^screenshots[^\]]*,\s*\d{4}\s*\]/);
    expect(source).not.toMatch(
      /screenshots[^\n]*\b(4174|4183|4185|4186|4192|5188)\b/,
    );
  });

  it('keeps the declared preview port when PREVIEW_PORT overrides the runtime port', () => {
    expect(
      resolveCaptureTargets('screenshots:2048', [], {
        scripts: SCRIPTS,
        spawnSync: uncachedDeclarationSpawnSync,
        env: { PREVIEW_PORT: '4999' },
      }),
    ).toEqual({
      script: 'scripts/capture-2048-screenshots.mjs',
      targets: ['desktop', 'mobile'],
      previewPort: 4183,
    });
  });
});

describe('capture script path target', () => {
  it('resolves the script declaration from the script path and passthrough', () => {
    expect(
      resolveCaptureTargets(CAPTURE_SCRIPT, ['--before'], {
        scripts: SCRIPTS,
        spawnSync: declarationSpawnSync,
      }),
    ).toEqual({
      script: CAPTURE_SCRIPT,
      targets: ['desktop', 'mobile'],
      previewPort: CAPTURE_SCRIPT_PORT,
    });
  });

  it('runs only the script path plus passthrough when printing the declaration', () => {
    const calls: string[][] = [];
    const declarationSpawnSync = ((
      command: string,
      args: readonly string[],
    ) => {
      calls.push([command, ...args]);
      return spawnSyncResult({
        stdout: JSON.stringify({
          script: CAPTURE_SCRIPT,
          targets: ['desktop'],
          previewPort: CAPTURE_SCRIPT_PORT,
        }),
      });
    }) as unknown as typeof spawnSync;

    expect(
      resolveCaptureTargets(CAPTURE_SCRIPT, ['--before', '--webkit'], {
        scripts: SCRIPTS,
        spawnSync: declarationSpawnSync,
        repoRoot: ROOT,
      }).script,
    ).toBe(CAPTURE_SCRIPT);
    expect(calls).toEqual([
      [
        process.execPath,
        CAPTURE_SCRIPT,
        '--before',
        '--webkit',
        '--print-capture-targets',
      ],
    ]);
  });

  it('fails readably when the script declaration is missing, invalid or mismatched', () => {
    const declaration = {
      script: CAPTURE_SCRIPT,
      targets: ['desktop'],
      previewPort: CAPTURE_SCRIPT_PORT,
    };
    const message = (stdout: string): string => {
      try {
        resolveCaptureTargets(CAPTURE_SCRIPT, [], {
          scripts: SCRIPTS,
          spawnSync: fakeSpawnSync({ status: 0, stdout }),
          repoRoot: ROOT,
        });
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      return '';
    };

    expect(message('')).toMatch(
      /Cannot resolve capture targets for "evidence\/plan-579-series-ui\/capture-series\.mjs".*did not print one JSON capture-target declaration \(empty stdout\)/,
    );
    expect(message('not json')).toMatch(
      /did not print one JSON capture-target declaration \(not json\)/,
    );
    expect(message('null')).toMatch(/is not a JSON object/);
    expect(
      message(JSON.stringify({ ...declaration, script: 'evidence/other.mjs' })),
    ).toMatch(
      'Capture target declaration script mismatch: expected ' +
        `"${CAPTURE_SCRIPT}", got "evidence/other.mjs".`,
    );
    expect(
      message(JSON.stringify({ ...declaration, targets: ['tablet'] })),
    ).toMatch(/Unknown capture target "tablet"/);
    expect(message(JSON.stringify({ ...declaration, targets: [] }))).toMatch(
      /declared no capture targets/,
    );
    expect(
      message(JSON.stringify({ script: CAPTURE_SCRIPT, targets: ['desktop'] })),
    ).toMatch(/declared no previewPort/);
    expect(
      message(JSON.stringify({ ...declaration, previewPort: 0 })),
    ).toMatch(/invalid previewPort 0.*between 1 and 65535/);
  });

  it('fails readably when the declaration process exits non-zero', () => {
    expect(() =>
      resolveCaptureTargets(CAPTURE_SCRIPT, [], {
        scripts: SCRIPTS,
        spawnSync: fakeSpawnSync({ status: 2, stderr: 'boom' }),
        repoRoot: ROOT,
      }),
    ).toThrow(
      /Cannot resolve capture targets for "evidence\/plan-579-series-ui\/capture-series\.mjs".*exited with code 2: boom/,
    );
  });
});

describe('docker run construction', () => {
  const image = resolveCaptureImage({ version: '1.64.1' });

  it('mounts the repository, injects the EGL contract and appends passthrough args', () => {
    const args = buildDockerRunArgs({
      target: 'screenshots:webkit',
      passthrough: ['--allow-historical-overwrite'],
      repoRoot: '/repo',
      image,
      spawnSync: declarationAwareSpawnSync(),
      containerImage: localCaptureImageName(),
      uid: 1000,
      gid: 1000,
      previewPort: 4174,
      env: { BASE_URL: 'http://127.0.0.1:5189' },
    });

    expect(args.slice(0, 2)).toEqual(['run', '--rm']);
    expect(args).toContain('--platform');
    expect(args[args.indexOf('--platform') + 1]).toBe(CAPTURE_PLATFORM);
    expect(args).toContain('--network');
    expect(args[args.indexOf('--network') + 1]).toBe('host');
    expect(args).toContain('--volume');
    expect(args[args.indexOf('--volume') + 1]).toBe('/repo:/work');
    expect(args).toContain('--user');
    expect(args[args.indexOf('--user') + 1]).toBe('1000:1000');

    const envArgs = envArgsOf(args);
    expect(envArgs).toContain('HOME=/tmp');
    expect(envArgs).toContain('CAPTURE_CONTAINER=1');
    expect(envArgs).toContain(`CAPTURE_IMAGE_TAG=${PLAYWRIGHT_IMAGE_PIN.tag}`);
    expect(envArgs).toContain(`CAPTURE_IMAGE_DIGEST=${PLAYWRIGHT_IMAGE_PIN.digest}`);
    expect(envArgs).toContain(`CAPTURE_PLATFORM=${CAPTURE_PLATFORM}`);
    expect(envArgs).toContain('CAPTURE_TARGET=webkit');
    expect(envArgs).toContain('CAPTURE_TARGET_DPR=2');
    for (const name of CAPTURE_EGL_VARS) {
      expect(envArgs).toContain(`${name}=${CAPTURE_EGL_ENV[name]}`);
    }
    expect(envArgs).toContain('PREVIEW_PORT=4174');
    expect(envArgs).toContain('BASE_URL=http://127.0.0.1:5189');

    expect(args.slice(-3)).toEqual([
      localCaptureImageName(),
      'screenshots:webkit',
      '--allow-historical-overwrite',
    ]);
    expect(image.reference).toBe(
      `${PLAYWRIGHT_IMAGE_REPOSITORY}:${PLAYWRIGHT_IMAGE_PIN.tag}@${PLAYWRIGHT_IMAGE_PIN.digest}`,
    );
  });

  it('runs a capture script path with node instead of an npm target', () => {
    const args = buildDockerRunArgs({
      target: `./evidence//plan-579-series-ui/./capture-series.mjs`,
      passthrough: ['--before', '--webkit'],
      repoRoot: ROOT,
      image,
      spawnSync: declarationAwareSpawnSync(),
      containerImage: localCaptureImageName(),
      previewPort: CAPTURE_SCRIPT_PORT,
      env: {},
    });

    const envArgs = envArgsOf(args);
    expect(envArgs).toContain('CAPTURE_TARGET=desktop,mobile');
    expect(envArgs).toContain('CAPTURE_TARGET_DPR=1,2');
    expect(envArgs).toContain(`PREVIEW_PORT=${CAPTURE_SCRIPT_PORT}`);
    // The normalized script path is the container command, not an npm target.
    expect(args.slice(-4)).toEqual([
      localCaptureImageName(),
      CAPTURE_SCRIPT,
      '--before',
      '--webkit',
    ]);
  });

  it('declares desktop DPR 1 and mobile DPR 2 for a Chromium screenshot target', () => {
    const args = buildDockerRunArgs({
      target: 'screenshots',
      repoRoot: '/repo',
      image,
      spawnSync: declarationAwareSpawnSync(),
      containerImage: localCaptureImageName(),
      previewPort: null,
      env: {},
    });
    const envArgs = envArgsOf(args);
    expect(envArgs).toContain('CAPTURE_TARGET=desktop,mobile');
    expect(envArgs).toContain('CAPTURE_TARGET_DPR=1,2');
    expect(envArgs.some((value) => value.startsWith('PREVIEW_PORT='))).toBe(false);
  });

  it('declares only mobile DPR 2 for the phone-only narrow modes', () => {
    const args = buildDockerRunArgs({
      target: 'screenshots:minesweeper:narrow',
      repoRoot: '/repo',
      image,
      spawnSync: declarationAwareSpawnSync(),
      containerImage: localCaptureImageName(),
      previewPort: 4186,
      env: {},
    });
    const envArgs = envArgsOf(args);
    expect(envArgs).toContain('CAPTURE_TARGET=mobile');
    expect(envArgs).toContain('CAPTURE_TARGET_DPR=2');
  });

  it('declares desktop and mobile-touch DPRs for the minesweeper after run', () => {
    const args = buildDockerRunArgs({
      target: 'screenshots:minesweeper',
      repoRoot: '/repo',
      image,
      spawnSync: declarationAwareSpawnSync(),
      containerImage: localCaptureImageName(),
      previewPort: 4186,
      env: {},
    });
    const envArgs = envArgsOf(args);
    expect(envArgs).toContain('CAPTURE_TARGET=desktop,mobile-touch');
    expect(envArgs).toContain('CAPTURE_TARGET_DPR=1,2.625');
  });

  it('declares only the Pixel 7 mobile-touch DPR for the touch-before mode', () => {
    const args = buildDockerRunArgs({
      target: 'screenshots:minesweeper',
      passthrough: ['--touch-before'],
      repoRoot: '/repo',
      image,
      spawnSync: declarationAwareSpawnSync(),
      containerImage: localCaptureImageName(),
      previewPort: 4186,
      env: {},
    });
    const envArgs = envArgsOf(args);
    expect(envArgs).toContain('CAPTURE_TARGET=mobile-touch');
    expect(envArgs).toContain('CAPTURE_TARGET_DPR=2.625');
  });

  it.each<[string, string[], string, string]>([
    ['screenshots', ['--webkit'], 'webkit', '2'],
    ['screenshots:minesweeper', ['--webkit'], 'webkit', '2'],
    ['screenshots:minesweeper', [], 'desktop,mobile-touch', '1,2.625'],
    ['screenshots:minesweeper', ['--touch-before'], 'mobile-touch', '2.625'],
    ['screenshots:minesweeper:touch-before', [], 'mobile-touch', '2.625'],
    ['screenshots:minesweeper:touch-before', ['--narrow'], 'mobile', '2'],
    ['screenshots:minesweeper', ['--narrow'], 'mobile', '2'],
    ['screenshots:2048', ['--touch-before'], 'desktop,mobile', '1,2'],
  ])(
    'injects the passthrough-aware target contract for %s %j',
    (target, passthrough, expectedTargets, expectedDprs) => {
      const args = buildDockerRunArgs({
        target,
        passthrough,
        repoRoot: '/repo',
        image,
        spawnSync: declarationAwareSpawnSync(),
        containerImage: localCaptureImageName(),
        previewPort: null,
        env: {},
      });
      const envArgs = envArgsOf(args);
      expect(envArgs).toContain(`CAPTURE_TARGET=${expectedTargets}`);
      expect(envArgs).toContain(`CAPTURE_TARGET_DPR=${expectedDprs}`);
      expect(args.slice(-(passthrough.length + 2))).toEqual([
        localCaptureImageName(),
        target,
        ...passthrough,
      ]);

      // The injected variables must satisfy the container-side assertion that
      // re-derives the targets from the same target + passthrough pair.
      const env = Object.fromEntries(
        envArgs.map((entry) => {
          const separator = entry.indexOf('=');
          return [entry.slice(0, separator), entry.slice(separator + 1)];
        }),
      );
      expect(() =>
        assertContainerCaptureEnvironment({
          env,
          targets: expectedTargets.split(','),
          version: image.version,
        }),
      ).not.toThrow();
    },
  );

  it('injects every container target declared preview port by default', () => {
    const declaredPorts = declaredPreviewPorts();
    const spawnSync = declaredPortSpawnSync(declaredPorts);

    for (const target of captureTargets(SCRIPTS)) {
      const { script } = parseCaptureScriptCommand(SCRIPTS[target]!, target);
      const declared = declaredPorts.get(script);
      expect(declared, target).toBeTypeOf('number');
      const args = buildDockerRunArgs({
        target,
        repoRoot: '/repo',
        image,
        spawnSync,
        containerImage: localCaptureImageName(),
        env: {},
      });
      expect(envArgsOf(args), target).toContain(`PREVIEW_PORT=${declared}`);
    }
  });
});

describe('container entry preflight', () => {
  it('reports a missing Docker CLI', () => {
    expect(() =>
      preflightDocker({
        spawnSync: fakeSpawnSync({
          error: Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' }),
          status: null,
        }),
      }),
    ).toThrow(/Docker CLI was not found/);
  });

  it('reports an unreachable Docker daemon with its stderr', () => {
    expect(() =>
      preflightDocker({
        spawnSync: fakeSpawnSync({
          status: 1,
          stderr: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock',
        }),
      }),
    ).toThrow(/Docker daemon is not reachable[\s\S]*Cannot connect to the Docker daemon/);
  });

  it('rejects a lockfile Playwright version that has no pinned image tag', () => {
    expect(() => resolveCaptureImage({ version: '1.65.0' })).toThrow(
      /does not match.*1\.65\.0|v1\.64\.1-noble/,
    );
  });
});

describe('capture image build input', () => {
  const DOCKERFILE_PATH = '/repo/docker/capture/Dockerfile';

  function readDockerfile(dockerfile = PINNED_DOCKERFILE) {
    return (path: string): string => {
      if (path === DOCKERFILE_PATH) {
        return dockerfile;
      }
      throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
    };
  }

  function recordingSpawnSync(results: FakeSpawnSyncResult[] = []) {
    const calls: string[][] = [];
    const spawnSyncFake = ((command: string, args: readonly string[]) => {
      calls.push([command, ...args]);
      return spawnSyncResult(results[calls.length - 1]);
    }) as unknown as typeof spawnSync;
    return { calls, spawnSync: spawnSyncFake };
  }

  function fingerprintOf(
    dockerfile = PINNED_DOCKERFILE,
    tag = PLAYWRIGHT_IMAGE_PIN.tag,
    digest = PLAYWRIGHT_IMAGE_PIN.digest,
    platform = CAPTURE_PLATFORM,
  ): string {
    return captureImageBuildInputFingerprint({ tag, digest, platform, dockerfile });
  }

  function inspectCall(localImage = localCaptureImageName()): string[] {
    return [
      'docker',
      'image',
      'inspect',
      '--format',
      `{{ index .Config.Labels "${CAPTURE_IMAGE_BUILD_LABEL}" }}`,
      localImage,
    ];
  }

  function platformInspectCall(localImage = localCaptureImageName()): string[] {
    return [
      'docker',
      'image',
      'inspect',
      '--format',
      '{{.Os}}/{{.Architecture}}',
      localImage,
    ];
  }

  function buildCall(
    fingerprint: string,
    localImage = localCaptureImageName(),
  ): string[] {
    return [
      'docker',
      'build',
      '--platform',
      CAPTURE_PLATFORM,
      '--label',
      `${CAPTURE_IMAGE_BUILD_LABEL}=${fingerprint}`,
      '--file',
      DOCKERFILE_PATH,
      '--tag',
      localImage,
      '/repo/docker/capture',
    ];
  }

  it('fingerprints the pin and the whole Dockerfile, stable for equal inputs', () => {
    const base = fingerprintOf();
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprintOf()).toBe(base);

    // Every build input is part of the fingerprint on its own.
    expect(fingerprintOf(`${PINNED_DOCKERFILE}LABEL changed=1\n`)).not.toBe(base);
    expect(
      captureImageBuildInputFingerprint({
        tag: 'v1.65.0-noble',
        digest: PLAYWRIGHT_IMAGE_PIN.digest,
        dockerfile: PINNED_DOCKERFILE,
      }),
    ).not.toBe(base);
    expect(
      captureImageBuildInputFingerprint({
        tag: PLAYWRIGHT_IMAGE_PIN.tag,
        digest: `sha256:${'0'.repeat(64)}`,
        dockerfile: PINNED_DOCKERFILE,
      }),
    ).not.toBe(base);
    expect(fingerprintOf(PINNED_DOCKERFILE, undefined, undefined, 'linux/arm64')).not.toBe(
      base,
    );
  });

  it('builds with the fingerprint label and amd64 platform when the image is missing', () => {
    const { calls, spawnSync: spawnSyncFake } = recordingSpawnSync([
      { status: 1, stderr: 'No such image' },
      { status: 0 },
      { status: 0, stdout: `${CAPTURE_PLATFORM}\n` },
    ]);

    expect(
      ensureCaptureImage({
        spawnSync: spawnSyncFake,
        readFile: readDockerfile(),
        repoRoot: '/repo',
      }),
    ).toBe(localCaptureImageName());
    expect(calls).toEqual([
      inspectCall(),
      buildCall(fingerprintOf()),
      platformInspectCall(),
    ]);
  });

  it('reuses the image only when its build label matches the fingerprint', () => {
    const { calls, spawnSync: spawnSyncFake } = recordingSpawnSync([
      { status: 0, stdout: `${fingerprintOf()}\n` },
      { status: 0, stdout: `${CAPTURE_PLATFORM}\n` },
    ]);

    expect(
      ensureCaptureImage({
        spawnSync: spawnSyncFake,
        readFile: readDockerfile(),
        repoRoot: '/repo',
      }),
    ).toBe(localCaptureImageName());
    expect(calls).toEqual([inspectCall(), platformInspectCall()]);
  });

  it('rejects an existing image whose inspected platform is not linux/amd64', () => {
    const { calls, spawnSync: spawnSyncFake } = recordingSpawnSync([
      { status: 0, stdout: `${fingerprintOf()}\n` },
      { status: 0, stdout: 'linux/arm64\n' },
    ]);

    let error: Error | undefined;
    try {
      ensureCaptureImage({
        spawnSync: spawnSyncFake,
        readFile: readDockerfile(),
        repoRoot: '/repo',
        target: 'screenshots:webkit',
      });
    } catch (caught) {
      error = caught as Error;
    }

    expect(error).toBeInstanceOf(Error);
    expect(error?.message).toContain('platform "linux/arm64"');
    expect(error?.message).toContain(`"${CAPTURE_PLATFORM}"`);
    expect(error?.message).toContain(PLAYWRIGHT_IMAGE_PIN.digest);
    expect(error?.message).toContain(
      'npm run screenshots:container -- screenshots:webkit',
    );
    expect(calls).toEqual([inspectCall(), platformInspectCall()]);
  });

  it('keeps a capture script path in the recapture command', () => {
    const { spawnSync: spawnSyncFake } = recordingSpawnSync([
      { status: 0, stdout: `${fingerprintOf()}\n` },
      { status: 0, stdout: 'linux/arm64\n' },
    ]);

    expect(() =>
      ensureCaptureImage({
        spawnSync: spawnSyncFake,
        readFile: readDockerfile(),
        repoRoot: '/repo',
        target: CAPTURE_SCRIPT,
      }),
    ).toThrow(
      `re-capture with: npm run screenshots:container -- ${CAPTURE_SCRIPT}`,
    );
  });

  it('validates the runtime (last) FROM of a multi-stage Dockerfile', () => {
    const multiStageDockerfile = `FROM busybox:1 AS build\n${PINNED_FROM}\n`;
    const { calls, spawnSync: spawnSyncFake } = recordingSpawnSync([
      { status: 0, stdout: `${fingerprintOf(multiStageDockerfile)}\n` },
      { status: 0, stdout: `${CAPTURE_PLATFORM}\n` },
    ]);

    expect(
      ensureCaptureImage({
        spawnSync: spawnSyncFake,
        readFile: readDockerfile(multiStageDockerfile),
        repoRoot: '/repo',
      }),
    ).toBe(localCaptureImageName());
    expect(calls).toEqual([inspectCall(), platformInspectCall()]);
  });

  it('rebuilds when the pinned tag/digest changes', () => {
    const changedTag = 'v1.65.0-noble';
    const changedDigest = `sha256:${'a'.repeat(64)}`;
    const changedDockerfile = `FROM ${PLAYWRIGHT_IMAGE_REPOSITORY}:${changedTag}@${changedDigest}\n`;
    const { calls, spawnSync: spawnSyncFake } = recordingSpawnSync([
      { status: 0, stdout: `${fingerprintOf()}\n` },
      { status: 0 },
      { status: 0, stdout: `${CAPTURE_PLATFORM}\n` },
    ]);

    expect(
      ensureCaptureImage({
        spawnSync: spawnSyncFake,
        readFile: readDockerfile(changedDockerfile),
        repoRoot: '/repo',
        tag: changedTag,
        digest: changedDigest,
      }),
    ).toBe(localCaptureImageName(changedTag));
    const changedImage = localCaptureImageName(changedTag);
    expect(calls).toEqual([
      inspectCall(changedImage),
      buildCall(
        fingerprintOf(changedDockerfile, changedTag, changedDigest),
        changedImage,
      ),
      platformInspectCall(changedImage),
    ]);
  });

  it('rebuilds when only the Dockerfile contents change', () => {
    const changedDockerfile = `${PINNED_DOCKERFILE}LABEL rebuild-check=1\n`;
    const { calls, spawnSync: spawnSyncFake } = recordingSpawnSync([
      { status: 0, stdout: `${fingerprintOf()}\n` },
      { status: 0 },
      { status: 0, stdout: `${CAPTURE_PLATFORM}\n` },
    ]);

    expect(
      ensureCaptureImage({
        spawnSync: spawnSyncFake,
        readFile: readDockerfile(changedDockerfile),
        repoRoot: '/repo',
      }),
    ).toBe(localCaptureImageName());
    expect(calls).toEqual([
      inspectCall(),
      buildCall(fingerprintOf(changedDockerfile)),
      platformInspectCall(),
    ]);
  });

  it.each(['', '<no value>\n'])(
    'rebuilds an image built before the label existed (%j)',
    (stdout) => {
      const { calls, spawnSync: spawnSyncFake } = recordingSpawnSync([
        { status: 0, stdout },
        { status: 0 },
        { status: 0, stdout: `${CAPTURE_PLATFORM}\n` },
      ]);

      expect(
        ensureCaptureImage({
          spawnSync: spawnSyncFake,
          readFile: readDockerfile(),
          repoRoot: '/repo',
        }),
      ).toBe(localCaptureImageName());
      expect(calls).toEqual([
        inspectCall(),
        buildCall(fingerprintOf()),
        platformInspectCall(),
      ]);
    },
  );

  it('fails with the expected and actual FROM when the Dockerfile drifts from the pin', () => {
    const driftedDigest = `sha256:${'b'.repeat(64)}`;
    const driftedDockerfile = PINNED_DOCKERFILE.replace(
      PLAYWRIGHT_IMAGE_PIN.digest,
      driftedDigest,
    );
    const { calls, spawnSync: spawnSyncFake } = recordingSpawnSync();

    expect(() =>
      ensureCaptureImage({
        spawnSync: spawnSyncFake,
        readFile: readDockerfile(driftedDockerfile),
        repoRoot: '/repo',
      }),
    ).toThrow(
      `Capture image base mismatch in ${DOCKERFILE_PATH}: ` +
        `expected FROM ${PLAYWRIGHT_IMAGE_REPOSITORY}:${PLAYWRIGHT_IMAGE_PIN.tag}@${PLAYWRIGHT_IMAGE_PIN.digest}, ` +
        `found FROM ${PLAYWRIGHT_IMAGE_REPOSITORY}:${PLAYWRIGHT_IMAGE_PIN.tag}@${driftedDigest}.`,
    );
    // The mismatch fails before Docker is touched, so no stale image can run.
    expect(calls).toEqual([]);
  });

  it('fails with a readable error when the Dockerfile has no FROM', () => {
    const { spawnSync: spawnSyncFake } = recordingSpawnSync();

    expect(() =>
      ensureCaptureImage({
        spawnSync: spawnSyncFake,
        readFile: readDockerfile('# no FROM here\n'),
        repoRoot: '/repo',
      }),
    ).toThrow(`${DOCKERFILE_PATH} has no FROM instruction`);
  });

  it('reports an unreadable Dockerfile with the image context', () => {
    const { calls, spawnSync: spawnSyncFake } = recordingSpawnSync();
    const detail = 'ENOENT: no such file or directory, open /repo/docker/capture/Dockerfile';

    expect(() =>
      ensureCaptureImage({
        spawnSync: spawnSyncFake,
        readFile: () => {
          throw new Error(detail);
        },
        repoRoot: '/repo',
      }),
    ).toThrow(`Cannot read ${DOCKERFILE_PATH} for ${localCaptureImageName()}: ${detail}`);
    // Reading fails before Docker is touched, so no inspect/build runs; the
    // error is wrapped with path + image instead of being rethrown raw.
    expect(calls).toEqual([]);
  });

  it('keeps the readable error and platform context when docker build fails', () => {
    const { spawnSync: spawnSyncFake } = recordingSpawnSync([
      { status: 1, stderr: 'No such image' },
      { status: 1, stderr: 'base image pull failed' },
    ]);

    let error: Error | undefined;
    try {
      ensureCaptureImage({
        spawnSync: spawnSyncFake,
        readFile: readDockerfile(),
        repoRoot: '/repo',
        target: 'screenshots:webkit',
      });
    } catch (caught) {
      error = caught as Error;
    }

    expect(error).toBeInstanceOf(Error);
    expect(error?.message).toContain(`Docker build for ${localCaptureImageName()}`);
    expect(error?.message).toContain(`platform ${CAPTURE_PLATFORM}`);
    expect(error?.message).toContain(PLAYWRIGHT_IMAGE_PIN.digest);
    expect(error?.message).toContain('failed (exit 1): base image pull failed');
    expect(error?.message).toContain(
      'npm run screenshots:container -- screenshots:webkit',
    );
  });
});

describe('on-demand dependency install', () => {
  const LOCK = '{"lockfileVersion":3}\n';
  const HASH = createHash('sha256').update(LOCK).digest('hex');

  function fakeFiles(entries: Record<string, string>) {
    const files = new Map(Object.entries(entries));
    return {
      files,
      readFile: (path: string): string => {
        const value = files.get(path);
        if (value === undefined) {
          throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
        }
        return value;
      },
      existsSync: (path: string): boolean => files.has(path),
      writeFile: (path: string, data: string): void => {
        files.set(path, data);
      },
    };
  }

  it('skips npm ci when the lock hash marker and node_modules are current', async () => {
    const spawn = fakeSpawn();
    const store = fakeFiles({
      '/repo/package-lock.json': LOCK,
      [`/repo/${CAPTURE_LOCK_HASH_FILE}`]: `${HASH}\n`,
      '/repo/node_modules': '',
    });

    await expect(
      ensureContainerDependencies({
        repoRoot: '/repo',
        env: {},
        spawn,
        readFile: store.readFile,
        existsSync: store.existsSync,
        writeFile: store.writeFile,
      }),
    ).resolves.toBe(false);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('runs npm ci and records the lock hash when node_modules is stale', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const spawn = fakeSpawn((command, args) => calls.push({ command, args: [...args] }));
    const store = fakeFiles({ '/repo/package-lock.json': LOCK });

    await expect(
      ensureContainerDependencies({
        repoRoot: '/repo',
        env: {},
        spawn,
        readFile: store.readFile,
        existsSync: store.existsSync,
        writeFile: store.writeFile,
      }),
    ).resolves.toBe(true);
    expect(calls).toEqual([
      { command: 'npm', args: ['ci', '--no-audit', '--no-fund'] },
    ]);
    expect(store.files.get(`/repo/${CAPTURE_LOCK_HASH_FILE}`)).toBe(`${HASH}\n`);
  });
});

describe('in-container capture run', () => {
  it('validates the injected environment and runs the npm target', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const code = await runContainerCapture({
      argv: ['screenshots:webkit', '--allow-historical-overwrite'],
      env: CONTAINER_ENV,
      spawn: fakeSpawn((command, args) => calls.push({ command, args: [...args] })),
      ensureDependencies: async () => false,
      logger: { log: () => {} },
    });

    expect(code).toBe(0);
    expect(calls).toEqual([
      {
        command: 'npm',
        args: ['run', 'screenshots:webkit', '--', '--allow-historical-overwrite'],
      },
    ]);
  });

  it('re-resolves a capture script path and runs node with the passthrough args', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const nodeSpawns: string[][] = [];
    const declarationAware = declarationAwareSpawnSync();
    const spawnSyncFake = ((command: string, args: readonly string[]) => {
      if (command === process.execPath) {
        nodeSpawns.push([command, ...args]);
      }
      return declarationAware(command, args);
    }) as unknown as typeof spawnSync;
    const code = await runContainerCapture({
      argv: [CAPTURE_SCRIPT, '--before', '--webkit'],
      env: {
        ...CONTAINER_ENV,
        CAPTURE_TARGET: 'desktop,mobile',
        CAPTURE_TARGET_DPR: '1,2',
      },
      spawn: fakeSpawn((command, args) => calls.push({ command, args: [...args] })),
      spawnSync: spawnSyncFake,
      ensureDependencies: async () => false,
      logger: { log: () => {} },
    });

    expect(code).toBe(0);
    // The container re-resolved the same script path declaration, then ran the
    // script directly instead of an npm target.
    expect(nodeSpawns).toEqual([
      [
        process.execPath,
        CAPTURE_SCRIPT,
        '--before',
        '--webkit',
        '--print-capture-targets',
      ],
    ]);
    expect(calls).toEqual([
      {
        command: process.execPath,
        args: [CAPTURE_SCRIPT, '--before', '--webkit'],
      },
    ]);
  });

  it('fails before running npm when a required EGL variable is missing', async () => {
    const calls: string[] = [];
    const env: Env = { ...CONTAINER_ENV };
    delete env.EGL_PLATFORM;

    await expect(
      runContainerCapture({
        argv: ['screenshots:webkit'],
        env,
        spawn: fakeSpawn((command) => calls.push(command)),
        ensureDependencies: async () => false,
        logger: { log: () => {} },
      }),
    ).rejects.toThrow(/EGL_PLATFORM/);
    expect(calls).toEqual([]);
  });

  it('fails before running npm when the target DPR contradicts the target', async () => {
    const calls: string[] = [];
    await expect(
      runContainerCapture({
        argv: ['screenshots:webkit'],
        env: { ...CONTAINER_ENV, CAPTURE_TARGET_DPR: '1' },
        spawn: fakeSpawn((command) => calls.push(command)),
        ensureDependencies: async () => false,
        logger: { log: () => {} },
      }),
    ).rejects.toThrow(/Capture DPR 1 does not match target "webkit": expected 2/);
    expect(calls).toEqual([]);
  });

  it('fails before running npm when the injected platform is missing or not amd64', async () => {
    const missing: Env = { ...CONTAINER_ENV };
    delete missing.CAPTURE_PLATFORM;
    const mismatched: Env = { ...CONTAINER_ENV, CAPTURE_PLATFORM: 'linux/arm64' };

    for (const env of [missing, mismatched]) {
      const calls: string[] = [];
      await expect(
        runContainerCapture({
          argv: ['screenshots:webkit'],
          env,
          spawn: fakeSpawn((command) => calls.push(command)),
          ensureDependencies: async () => false,
          logger: { log: () => {} },
        }),
      ).rejects.toThrow(/CAPTURE_PLATFORM/);
      expect(calls).toEqual([]);
    }
  });

  it('validates the targets derived from the passthrough flags', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const code = await runContainerCapture({
      argv: ['screenshots', '--webkit'],
      env: CONTAINER_ENV,
      spawn: fakeSpawn((command, args) => calls.push({ command, args: [...args] })),
      ensureDependencies: async () => false,
      logger: { log: () => {} },
    });

    expect(code).toBe(0);
    expect(calls).toEqual([
      { command: 'npm', args: ['run', 'screenshots', '--', '--webkit'] },
    ]);
  });

  it('rejects a CAPTURE_TARGET list that ignores the passthrough flags', async () => {
    const calls: string[] = [];
    await expect(
      runContainerCapture({
        argv: ['screenshots', '--webkit'],
        env: {
          ...CONTAINER_ENV,
          CAPTURE_TARGET: 'desktop,mobile',
          CAPTURE_TARGET_DPR: '1,2',
        },
        spawn: fakeSpawn((command) => calls.push(command)),
        ensureDependencies: async () => false,
        logger: { log: () => {} },
      }),
    ).rejects.toThrow(
      /Capture target "webkit" does not match CAPTURE_TARGET="desktop,mobile"/,
    );
    expect(calls).toEqual([]);
  });
});

describe('host container capture run', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  function hostHarness({
    exitCode = 0,
    env = {},
    target = 'screenshots:webkit',
    passthrough = [],
    checkPort = vi.fn(async () => {}),
    readFile = fakeHostReadFile,
    spawnSync: declarationSpawnSync = declarationAwareSpawnSync(),
  }: {
    exitCode?: number;
    env?: Env;
    target?: string;
    passthrough?: string[];
    checkPort?: (port: number, host?: string) => Promise<void>;
    readFile?: (path: string) => string;
    spawnSync?: typeof spawnSync;
  } = {}) {
    const argv = [target, ...passthrough];
    const logDir = mkdtempSync(join(tmpdir(), 'capture-container-'));
    tempDirs.push(logDir);
    const now = '2026-11-12T00-00-00-000Z';
    const logPath = join(logDir, `${captureTargetLogSlug(target)}-${now}.log`);
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const spawn = vi.fn((command: string, args: readonly string[]) => {
      calls.push({ command, args: [...args] });
      const child = fakeDockerRunChild();
      queueMicrotask(() => {
        child.stdout.write('container stdout\n');
        child.stderr.write('container stderr\n');
        child.stdout.end();
        child.stderr.end();
        child.emit('exit', exitCode, null);
      });
      return child;
    });
    const logger = { log: vi.fn() };
    const options: RunContainerCaptureOptions = {
      argv,
      env,
      spawn: spawn as unknown as NonNullable<RunContainerCaptureOptions['spawn']>,
      spawnSync: declarationSpawnSync,
      readFile,
      existsSync: () => true,
      repoRoot: '/repo',
      logDir,
      ensureDependencies: async () => false,
      checkPort,
      logger,
      now: () => now,
      uid: 1000,
      gid: 1000,
    };
    return { options, calls, spawn, logger, checkPort, logPath };
  }

  it('spawns docker run with the built args and forwards child output', async () => {
    const harness = hostHarness();
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    await expect(runContainerCapture(harness.options)).resolves.toBe(0);

    expect(harness.calls).toHaveLength(1);
    const [call] = harness.calls;
    expect(call?.command).toBe('docker');
    expect(call?.args.slice(0, 2)).toEqual(['run', '--rm']);
    expect(call?.args).toContain(localCaptureImageName());
    expect(call?.args).toContain('--platform');
    expect(call?.args[call.args.indexOf('--platform') + 1]).toBe(CAPTURE_PLATFORM);
    expect(envArgsOf(call?.args ?? [])).toContain(`CAPTURE_PLATFORM=${CAPTURE_PLATFORM}`);
    expect(envArgsOf(call?.args ?? [])).toContain('CAPTURE_TARGET=webkit');
    expect(envArgsOf(call?.args ?? [])).toContain('CAPTURE_TARGET_DPR=2');
    expect(call?.args.slice(-1)).toEqual(['screenshots:webkit']);
    expect(harness.logger.log).toHaveBeenCalledWith(`capture log: ${harness.logPath}`);

    const written = (spy: { mock: { calls: unknown[][] } }) =>
      spy.mock.calls.map(([chunk]) => String(chunk)).join('');
    expect(written(stdout)).toContain('container stdout');
    expect(written(stderr)).toContain('container stderr');
    await vi.waitFor(
      () => {
        const log = readFileSync(harness.logPath, 'utf8');
        expect(log).toContain('container stdout\n');
        expect(log).toContain('container stderr\n');
      },
      { timeout: 5000 },
    );

    stdout.mockRestore();
    stderr.mockRestore();
  });

  it('resolves a capture script path on the host and runs node inside docker', async () => {
    const nodeSpawns: string[][] = [];
    const declarationAware = declarationAwareSpawnSync();
    const spawnSyncFake = ((command: string, args: readonly string[]) => {
      if (command === process.execPath) {
        nodeSpawns.push([command, ...args]);
      }
      return declarationAware(command, args);
    }) as unknown as typeof spawnSync;
    const harness = hostHarness({
      target: CAPTURE_SCRIPT,
      passthrough: ['--before', '--webkit'],
      env: {},
      spawnSync: spawnSyncFake,
    });
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    await expect(runContainerCapture(harness.options)).resolves.toBe(0);

    // The host resolved the declaration with node <script> <passthrough...>.
    expect(nodeSpawns).toEqual([
      [
        process.execPath,
        CAPTURE_SCRIPT,
        '--before',
        '--webkit',
        '--print-capture-targets',
      ],
    ]);
    expect(harness.checkPort).toHaveBeenCalledWith(CAPTURE_SCRIPT_PORT);
    expect(harness.calls).toHaveLength(1);
    const envArgs = envArgsOf(harness.calls[0]?.args ?? []);
    expect(envArgs).toContain('CAPTURE_TARGET=desktop,mobile');
    expect(envArgs).toContain('CAPTURE_TARGET_DPR=1,2');
    expect(envArgs).toContain(`PREVIEW_PORT=${CAPTURE_SCRIPT_PORT}`);
    expect(harness.calls[0]?.args.slice(-3)).toEqual([
      CAPTURE_SCRIPT,
      '--before',
      '--webkit',
    ]);
    // The log name flattens the script path into one safe file name.
    expect(harness.logPath).toContain(
      'evidence-plan-579-series-ui-capture-series.mjs-',
    );
    expect(harness.logger.log).toHaveBeenCalledWith(
      `capture log: ${harness.logPath}`,
    );
    await vi.waitFor(
      () => {
        expect(readFileSync(harness.logPath, 'utf8')).toContain('container stdout\n');
      },
      { timeout: 5000 },
    );
  });

  it('rejects a non-amd64 image before spawning docker run or writing evidence', async () => {
    const declarationAware = declarationAwareSpawnSync();
    const spawnSyncFake = ((command: string, args: readonly string[]) => {
      if (command === process.execPath) {
        return declarationAware(command, args);
      }
      if (isPlatformInspect(args)) {
        return dockerPlatformResult('linux/arm64');
      }
      return spawnSyncResult();
    }) as unknown as typeof spawnSync;
    const harness = hostHarness({ spawnSync: spawnSyncFake });

    const error = await runContainerCapture(harness.options).catch(
      (reason: unknown) => reason,
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('platform "linux/arm64"');
    expect((error as Error).message).toContain(`"${CAPTURE_PLATFORM}"`);
    expect((error as Error).message).toContain(PLAYWRIGHT_IMAGE_PIN.digest);
    expect((error as Error).message).toContain(
      'npm run screenshots:container -- screenshots:webkit',
    );
    expect(harness.spawn).not.toHaveBeenCalled();
    expect(harness.logger.log).not.toHaveBeenCalled();
  });

  it('injects the passthrough-derived capture targets on the host path', async () => {
    const harness = hostHarness({
      target: 'screenshots:2048:before',
      passthrough: ['--webkit'],
    });
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    await expect(runContainerCapture(harness.options)).resolves.toBe(0);

    expect(harness.calls).toHaveLength(1);
    const envArgs = envArgsOf(harness.calls[0]?.args ?? []);
    expect(envArgs).toContain('CAPTURE_TARGET=webkit');
    expect(envArgs).toContain('CAPTURE_TARGET_DPR=2');
    expect(harness.calls[0]?.args.slice(-2)).toEqual([
      'screenshots:2048:before',
      '--webkit',
    ]);
    await vi.waitFor(
      () => {
        expect(readFileSync(harness.logPath, 'utf8')).toContain('container stdout\n');
      },
      { timeout: 5000 },
    );
  });

  it('prechecks and injects every container target declared preview port', async () => {
    const declaredPorts = declaredPreviewPorts();
    const spawnSync = declaredPortSpawnSync(declaredPorts);
    const readFile = fullScriptsHostReadFile();
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const declaredFor = (target: string): number => {
      const { script } = parseCaptureScriptCommand(SCRIPTS[target]!, target);
      return declaredPorts.get(script)!;
    };
    const flushLog = (logPath: string) =>
      vi.waitFor(
        () => {
          expect(readFileSync(logPath, 'utf8')).toContain('container stdout\n');
        },
        { timeout: 5000 },
      );

    for (const target of captureTargets(SCRIPTS)) {
      const declared = declaredFor(target);

      const declaredCheck = vi.fn(async () => {});
      const declaredRun = hostHarness({
        target,
        env: {},
        checkPort: declaredCheck,
        readFile,
        spawnSync,
      });
      await expect(runContainerCapture(declaredRun.options)).resolves.toBe(0);
      expect(declaredCheck, target).toHaveBeenCalledWith(declared);
      expect(
        envArgsOf(declaredRun.calls[0]?.args ?? []),
        target,
      ).toContain(`PREVIEW_PORT=${declared}`);
      await flushLog(declaredRun.logPath);

      const overrideCheck = vi.fn(async () => {});
      const overrideRun = hostHarness({
        target,
        env: { PREVIEW_PORT: '4999' },
        checkPort: overrideCheck,
        readFile,
        spawnSync,
      });
      await expect(runContainerCapture(overrideRun.options)).resolves.toBe(0);
      expect(overrideCheck, target).toHaveBeenCalledWith(4999);
      expect(
        envArgsOf(overrideRun.calls[0]?.args ?? []),
        target,
      ).toContain('PREVIEW_PORT=4999');
      // The override changes the runtime port only; the declaration stays put.
      expect(declaredFor(target), target).toBe(declared);
      await flushLog(overrideRun.logPath);
    }
  });

  it('uses the port the declaration reports, not a target-name table', async () => {
    // 5001 is no script's default and appeared in no hand-written port table,
    // so only a declaration-sourced port can pass these assertions.
    const sentinelPort = 5001;
    const nodeSpawns: string[][] = [];
    const sentinelSpawnSync = ((command: string, args: readonly string[]) => {
      if (command === process.execPath) {
        nodeSpawns.push([command, ...args]);
        return spawnSyncResult({
          stdout: JSON.stringify({
            script: args[0],
            targets: ['desktop', 'mobile'],
            previewPort: sentinelPort,
          }),
        });
      }
      if (isPlatformInspect(args)) {
        return dockerPlatformResult();
      }
      return spawnSyncResult();
    }) as unknown as typeof spawnSync;
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const flushLog = (logPath: string) =>
      vi.waitFor(
        () => {
          expect(readFileSync(logPath, 'utf8')).toContain('container stdout\n');
        },
        { timeout: 5000 },
      );

    const checkPort = vi.fn(async () => {});
    const harness = hostHarness({
      target: 'screenshots:webkit',
      env: {},
      checkPort,
      spawnSync: sentinelSpawnSync,
    });
    await expect(runContainerCapture(harness.options)).resolves.toBe(0);
    expect(checkPort).toHaveBeenCalledWith(sentinelPort);
    const envArgs = envArgsOf(harness.calls[0]?.args ?? []);
    expect(envArgs).toContain(`PREVIEW_PORT=${sentinelPort}`);
    expect(envArgs).toContain('CAPTURE_TARGET=desktop,mobile');
    // The declaration is resolved once on the host and then reused by the
    // docker-run argument builder: dropping that reuse spawns the target script
    // a second time, which this assertion makes observable.
    expect(nodeSpawns).toHaveLength(1);
    expect(nodeSpawns[0]?.at(-1)).toBe('--print-capture-targets');
    await flushLog(harness.logPath);

    const overrideCheck = vi.fn(async () => {});
    const overrideHarness = hostHarness({
      target: 'screenshots:webkit',
      env: { PREVIEW_PORT: '5002' },
      checkPort: overrideCheck,
      spawnSync: sentinelSpawnSync,
    });
    await expect(runContainerCapture(overrideHarness.options)).resolves.toBe(0);
    expect(overrideCheck).toHaveBeenCalledWith(5002);
    expect(envArgsOf(overrideHarness.calls[0]?.args ?? [])).toContain(
      'PREVIEW_PORT=5002',
    );
    // One resolution per host run; the override must not add a second spawn.
    expect(nodeSpawns).toHaveLength(2);
    await flushLog(overrideHarness.logPath);
  });

  it('skips the host port probe when BASE_URL points at an external preview', async () => {
    const checkPort = vi.fn(async () => {
      throw new Error('port 4174 is already in use');
    });
    const harness = hostHarness({
      env: { BASE_URL: 'http://127.0.0.1:5189' },
      checkPort,
    });
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    await expect(runContainerCapture(harness.options)).resolves.toBe(0);

    expect(checkPort).not.toHaveBeenCalled();
    expect(harness.calls).toHaveLength(1);
    const envArgs = envArgsOf(harness.calls[0]?.args ?? []);
    expect(envArgs).toContain('BASE_URL=http://127.0.0.1:5189');
    expect(envArgs).toContain('PREVIEW_PORT=4174');
    expect(harness.calls[0]?.args.slice(-1)).toEqual(['screenshots:webkit']);
    await vi.waitFor(
      () => {
        expect(readFileSync(harness.logPath, 'utf8')).toContain('container stdout\n');
      },
      { timeout: 5000 },
    );
  });

  it.each(['screenshots:2048:before', 'screenshots:breakout:before'])(
    'accepts %s when its default host port is busy and BASE_URL is set',
    async (target) => {
      const checkPort = vi.fn(async () => {
        throw new Error(`port for ${target} is already in use`);
      });
      const harness = hostHarness({
        target,
        env: { BASE_URL: 'http://127.0.0.1:5189' },
        checkPort,
      });
      vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

      await expect(runContainerCapture(harness.options)).resolves.toBe(0);

      expect(checkPort).not.toHaveBeenCalled();
      expect(harness.calls).toHaveLength(1);
      expect(harness.calls[0]?.args.slice(-1)).toEqual([target]);
      expect(envArgsOf(harness.calls[0]?.args ?? [])).toContain(
        'BASE_URL=http://127.0.0.1:5189',
      );
      await vi.waitFor(
        () => {
          expect(readFileSync(harness.logPath, 'utf8')).toContain('container stdout\n');
        },
        { timeout: 5000 },
      );
    },
  );

  it('still probes the default host port when BASE_URL is an empty string', async () => {
    const harness = hostHarness({ env: { BASE_URL: '' } });
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    await expect(runContainerCapture(harness.options)).resolves.toBe(0);

    expect(harness.checkPort).toHaveBeenCalledWith(4174);
    const envArgs = envArgsOf(harness.calls[0]?.args ?? []);
    expect(envArgs).toContain('PREVIEW_PORT=4174');
    expect(envArgs.some((value) => value.startsWith('BASE_URL='))).toBe(false);
    await vi.waitFor(
      () => {
        expect(readFileSync(harness.logPath, 'utf8')).toContain('container stdout\n');
      },
      { timeout: 5000 },
    );
  });

  it.each<[string, Env]>([
    ['unset', {}],
    ['an empty string', { BASE_URL: '' }],
  ])(
    'wraps a preview-port failure with the capture target name when BASE_URL is %s',
    async (_label, env) => {
      const checkPort = vi.fn(async () => {
        throw new Error('port 4174 is already in use');
      });
      const harness = hostHarness({ checkPort, env });

      await expect(runContainerCapture(harness.options)).rejects.toThrow(
        'Cannot run container capture "screenshots:webkit": port 4174 is already in use',
      );
      expect(checkPort).toHaveBeenCalledWith(4174);
      expect(harness.spawn).not.toHaveBeenCalled();
      expect(harness.logger.log).not.toHaveBeenCalled();
    },
  );

  it('checks the host port configured through PREVIEW_PORT', async () => {
    const harness = hostHarness({ env: { PREVIEW_PORT: '4999' } });
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    await expect(runContainerCapture(harness.options)).resolves.toBe(0);
    expect(harness.checkPort).toHaveBeenCalledWith(4999);
    expect(envArgsOf(harness.calls[0]?.args ?? [])).toContain('PREVIEW_PORT=4999');
    await vi.waitFor(
      () => {
        expect(readFileSync(harness.logPath, 'utf8')).toContain('container stdout\n');
      },
      { timeout: 5000 },
    );
  });

  it('fails with the log path when docker exits non-zero', async () => {
    const harness = hostHarness({ exitCode: 3 });
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const error = await runContainerCapture(harness.options).catch(
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(
      'Container capture "screenshots:webkit" failed (exit 3).',
    );
    expect((error as Error).message).toContain(harness.logPath);
    await vi.waitFor(
      () => {
        expect(readFileSync(harness.logPath, 'utf8')).toContain('container stdout\n');
      },
      { timeout: 5000 },
    );
  });
});

describe('fixed capture environment deployment files', () => {
  const image = resolveCaptureImage({ version: '1.64.1' });

  it('pins the Dockerfile to the same image digest and EGL contract', () => {
    const dockerfile = readFileSync(
      join(ROOT, 'docker', 'capture', 'Dockerfile'),
      'utf8',
    );
    expect(dockerfile).toContain(`FROM ${image.reference}`);
    expect(dockerfile).toContain('ENV EGL_PLATFORM=surfaceless');
    expect(dockerfile).toContain('ENV LIBGL_ALWAYS_SOFTWARE=1');
    expect(dockerfile).toContain(
      'ENV __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/50_mesa.json',
    );
    // The fixed contract keeps the official fonts and installs nothing extra.
    expect(dockerfile).not.toMatch(/apt-get\s+install/);
    expect(dockerfile).toContain('fonts-wqy-zenhei');
  });

  it('exposes the container entry as an npm script', () => {
    const packageJson = JSON.parse(
      readFileSync(join(ROOT, 'package.json'), 'utf8'),
    ) as { scripts?: Record<string, string> };
    expect(packageJson.scripts?.['screenshots:container']).toBe(
      'node scripts/run-container-capture.mjs',
    );
  });
});
