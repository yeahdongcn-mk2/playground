import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CAPTURE_PLATFORM,
  PLAYWRIGHT_IMAGE_PIN,
  PLAYWRIGHT_IMAGE_REPOSITORY,
} from '../../scripts/lib/capture-env.mjs';
import { pinnedImageReference } from '../../scripts/lib/container-run.mjs';
import {
  CI_DEFAULT_STEP_NAMES,
  CI_E2E_STEP,
  CI_STEP_NAMES,
  buildCiDockerArgs,
  ciInnerScript,
  currentCallerIdentity,
  formatCiCommand,
  packageLockHash,
  parseCiArgs,
  resolveCiSteps,
  runCiContainer,
  runDockerContainer,
} from '../../scripts/run-ci-container.mjs';
import type {
  CiSpawn,
  CiSpawnChild,
  CiSpawnSync,
  CiSpawnSyncResult,
} from '../../scripts/run-ci-container.mjs';

const REPO_ROOT = '/home/tester/work/plan-520-implement-0-69df4e3c8644';
const PROJECT_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CLI_SCRIPT = fileURLToPath(
  new URL('../../scripts/run-ci-container.mjs', import.meta.url),
);
const UID = 1000;
const GID = 1000;
const LOCK_HASH = 'a'.repeat(64);
const PINNED_IMAGE = `${PLAYWRIGHT_IMAGE_REPOSITORY}:${PLAYWRIGHT_IMAGE_PIN.tag}@${PLAYWRIGHT_IMAGE_PIN.digest}`;
const LOCK_MARKER = 'node_modules/.capture-package-lock-hash';

interface SpawnSyncCall {
  readonly command: string;
  readonly args: readonly string[];
}

interface SpawnSyncStub {
  readonly spawnSync: CiSpawnSync;
  readonly calls: SpawnSyncCall[];
}

function createSpawnSyncStub({
  platform = CAPTURE_PLATFORM,
  infoError,
  infoStatus,
  infoStderr = '',
  inspectError,
  inspectStatus,
  inspectStderr = '',
}: {
  platform?: string;
  infoError?: NodeJS.ErrnoException;
  infoStatus?: number;
  infoStderr?: string;
  inspectError?: NodeJS.ErrnoException;
  inspectStatus?: number;
  inspectStderr?: string;
} = {}): SpawnSyncStub {
  const calls: SpawnSyncCall[] = [];
  const spawnSync: CiSpawnSync = (command, args): CiSpawnSyncResult => {
    calls.push({ command, args });
    if (args[0] === 'info') {
      if (infoError !== undefined) {
        return { error: infoError };
      }
      if (infoStatus !== undefined) {
        return { status: infoStatus, stdout: '', stderr: infoStderr };
      }
      return { status: 0, stdout: '28.5.1\n', stderr: '' };
    }
    if (args[0] === 'image' && args[1] === 'inspect') {
      if (inspectError !== undefined) {
        return { error: inspectError };
      }
      if (inspectStatus !== undefined) {
        return { status: inspectStatus, stdout: '', stderr: inspectStderr };
      }
      return { status: 0, stdout: `${platform}\n`, stderr: '' };
    }
    return { status: 1, stdout: '', stderr: 'unexpected docker call' };
  };
  return { spawnSync, calls };
}

class FakeDockerChild extends EventEmitter {
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
}

interface SpawnCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: { readonly stdio: 'inherit' };
}

interface SpawnStub {
  readonly spawn: CiSpawn;
  readonly calls: SpawnCall[];
}

interface SpawnChildBehavior {
  readonly exitCode?: number | null;
  readonly signal?: NodeJS.Signals | null;
  readonly emitError?: Error;
  readonly throwError?: Error;
}

/**
 * A spawn seam that scripts one lifecycle outcome: a normal exit, a numeric or
 * signal exit, an asynchronous `error` event, or a synchronous throw.
 */
function createScriptedSpawnStub(behavior: SpawnChildBehavior = {}): SpawnStub {
  const calls: SpawnCall[] = [];
  const spawn: CiSpawn = (command, args, options) => {
    calls.push({ command, args, options });
    if (behavior.throwError !== undefined) {
      throw behavior.throwError;
    }
    const child = new FakeDockerChild();
    queueMicrotask(() => {
      if (behavior.emitError !== undefined) {
        child.emit('error', behavior.emitError);
        return;
      }
      const code = behavior.exitCode === undefined ? 0 : behavior.exitCode;
      const signal = behavior.signal ?? null;
      child.exitCode = typeof code === 'number' ? code : null;
      child.signalCode = signal;
      child.emit('exit', code, signal);
    });
    return child as unknown as CiSpawnChild;
  };
  return { spawn, calls };
}

function createSpawnStub(exitCode = 0): SpawnStub {
  return createScriptedSpawnStub({ exitCode });
}

/** A spawn seam that fails the test if a dry run touches Docker. */
function forbiddenSpawn(): CiSpawn {
  return () => {
    throw new Error('spawn must not be called');
  };
}

function forbiddenSpawnSync(): CiSpawnSync {
  return () => {
    throw new Error('spawnSync must not be called');
  };
}

function commandScript(args: readonly string[]): string {
  const imageIndex = args.indexOf(PINNED_IMAGE);
  expect(imageIndex).toBeGreaterThan(-1);
  const command = args.slice(imageIndex + 1);
  expect(command.slice(0, -1)).toEqual(['bash', '-e', '-u', '-o', 'pipefail', '-c']);
  return command.at(-1) ?? '';
}

interface RunCiWithStubOptions {
  readonly argv?: readonly string[];
  readonly spawn: CiSpawn;
  readonly spawnSync: CiSpawnSync;
  readonly getuid?: () => number;
  readonly getgid?: () => number;
}

/** Run the entry with the test's repo root, identity and lockfile seams. */
function runCiWith({
  argv = ['--steps', 'typecheck'],
  spawn,
  spawnSync,
  getuid = () => UID,
  getgid = () => GID,
}: RunCiWithStubOptions): Promise<number> {
  return runCiContainer({
    argv,
    repoRoot: REPO_ROOT,
    spawn,
    spawnSync,
    getuid,
    getgid,
    readFile: () => Buffer.from('lockfile'),
  });
}

interface CliResult {
  readonly status: number | null;
  readonly error: Error | undefined;
  readonly stdout: string;
  readonly stderr: string;
}

/** Execute the real entry file as a child process. */
function runCli(args: readonly string[]): CliResult {
  const result = spawnSync(process.execPath, [CLI_SCRIPT, ...args], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    timeout: 30_000,
  });
  return {
    status: result.status,
    error: result.error,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

describe('parseCiArgs', () => {
  it('defaults to a normal run without e2e and without a step override', () => {
    expect(parseCiArgs([])).toEqual({ e2e: false, dryRun: false, steps: null });
  });

  it('accepts --e2e, --steps with a value and --steps=<csv>', () => {
    expect(parseCiArgs(['--e2e', '--dry-run'])).toEqual({
      e2e: true,
      dryRun: true,
      steps: null,
    });
    expect(parseCiArgs(['--steps', 'lint, typecheck']).steps).toEqual([
      'lint',
      'typecheck',
    ]);
    expect(parseCiArgs(['--steps=build']).steps).toEqual(['build']);
  });

  it('rejects a missing step list and unknown options readably', () => {
    expect(() => parseCiArgs(['--steps'])).toThrow(/--steps needs a comma-separated/);
    expect(() => parseCiArgs(['--steps='])).toThrow(/at least one step/);
    expect(() => parseCiArgs(['--deploy'])).toThrow(/Unknown option "--deploy"/);
  });
});

describe('resolveCiSteps', () => {
  it('runs install, typecheck, lint, unit tests and build by default', () => {
    expect(resolveCiSteps()).toEqual([...CI_DEFAULT_STEP_NAMES]);
    expect(resolveCiSteps()).toEqual([
      'install',
      'typecheck',
      'lint',
      'test:unit',
      'build',
    ]);
  });

  it('appends e2e only when asked', () => {
    expect(resolveCiSteps({ e2e: true })).toEqual([
      ...CI_DEFAULT_STEP_NAMES,
      CI_E2E_STEP,
    ]);
    expect(resolveCiSteps()).not.toContain(CI_E2E_STEP);
  });

  it('runs only the requested steps in canonical order', () => {
    expect(resolveCiSteps({ steps: ['build', 'lint', 'typecheck'] })).toEqual([
      'typecheck',
      'lint',
      'build',
    ]);
    expect(resolveCiSteps({ steps: ['unit'] })).toEqual(['test:unit']);
  });

  it('rejects an unknown step name with the valid list', () => {
    expect(() => resolveCiSteps({ steps: ['deploy'] })).toThrow(
      /Unknown CI step "deploy".*install, typecheck, lint, test:unit, build, test:e2e/,
    );
  });
});

describe('currentCallerIdentity', () => {
  it('uses the reported uid and gid', () => {
    expect(currentCallerIdentity({ getuid: () => 1500, getgid: () => 1600 })).toEqual({
      uid: 1500,
      gid: 1600,
    });
  });

  it('refuses root before building any docker argv', () => {
    expect(() =>
      currentCallerIdentity({ getuid: () => 0, getgid: () => 0 }),
    ).toThrow(/Refusing to run container CI steps as root/);
  });

  it('rejects a host without POSIX uid / gid', () => {
    expect(() =>
      currentCallerIdentity({
        getuid: null as unknown as () => number,
        getgid: null as unknown as () => number,
      }),
    ).toThrow(/POSIX caller identity/);
  });
});

describe('buildCiDockerArgs', () => {
  it('always runs as the caller with the pinned image and worktree mount', () => {
    const args = buildCiDockerArgs({
      repoRoot: REPO_ROOT,
      steps: [...CI_DEFAULT_STEP_NAMES],
      uid: UID,
      gid: GID,
      lockHash: LOCK_HASH,
    });

    expect(args.slice(0, 2)).toEqual(['run', '--rm']);
    expect(args[args.indexOf('--ipc') + 1]).toBe('host');
    expect(args[args.indexOf('--platform') + 1]).toBe('linux/amd64');
    expect(args[args.indexOf('--user') + 1]).toBe(`${UID}:${GID}`);
    expect(args[args.indexOf('-v') + 1]).toBe(`${REPO_ROOT}:/work`);
    expect(args[args.indexOf('-w') + 1]).toBe('/work');
    expect(args).toContain(PINNED_IMAGE);
    expect(args).not.toContain('--privileged');
    expect(args).not.toContain('0:0');
  });

  it('keeps the image consistent with PLAYWRIGHT_IMAGE_PIN, never a bare tag', () => {
    const args = buildCiDockerArgs({
      repoRoot: REPO_ROOT,
      steps: ['typecheck'],
      uid: UID,
      gid: GID,
    });

    expect(PINNED_IMAGE).toBe(pinnedImageReference());
    expect(args).toContain(PINNED_IMAGE);
    expect(args).not.toContain(`${PLAYWRIGHT_IMAGE_REPOSITORY}:${PLAYWRIGHT_IMAGE_PIN.tag}`);
    expect(CAPTURE_PLATFORM).toBe('linux/amd64');
  });

  it('refuses uid 0 even when the caller passes it explicitly', () => {
    expect(() =>
      buildCiDockerArgs({
        repoRoot: REPO_ROOT,
        steps: ['typecheck'],
        uid: 0,
        gid: 0,
      }),
    ).toThrow(/root \(uid 0\)/);
  });

  it('runs the default steps in the documented order', () => {
    const script = commandScript(
      buildCiDockerArgs({
        repoRoot: REPO_ROOT,
        steps: [...CI_DEFAULT_STEP_NAMES],
        uid: UID,
        gid: GID,
        lockHash: LOCK_HASH,
      }),
    );

    expect(script).toContain('set -euo pipefail');
    expect(script).toContain('npm ci --no-audit --no-fund');
    expect(script).toContain(LOCK_HASH);
    expect(script).toContain(`/work/${LOCK_MARKER}`);

    const order = [
      'npm ci',
      'npm run typecheck',
      'npm run lint',
      'npm run test:unit',
      'npm run build',
    ];
    let previous = -1;
    for (const command of order) {
      const at = script.indexOf(command);
      expect(at).toBeGreaterThan(previous);
      previous = at;
    }
  });

  it('includes the e2e command only when the e2e step runs', () => {
    const defaultScript = commandScript(
      buildCiDockerArgs({
        repoRoot: REPO_ROOT,
        steps: resolveCiSteps(),
        uid: UID,
        gid: GID,
        lockHash: LOCK_HASH,
      }),
    );
    const e2eScript = commandScript(
      buildCiDockerArgs({
        repoRoot: REPO_ROOT,
        steps: resolveCiSteps({ e2e: true }),
        uid: UID,
        gid: GID,
        lockHash: LOCK_HASH,
      }),
    );

    expect(defaultScript).not.toContain('npm run test:e2e');
    expect(e2eScript).toContain('npm run test:e2e');
    expect(e2eScript.indexOf('npm run test:e2e')).toBeGreaterThan(
      e2eScript.indexOf('npm run build'),
    );
  });

  it('runs only the requested steps and skips npm ci / e2e when not selected', () => {
    const script = commandScript(
      buildCiDockerArgs({
        repoRoot: REPO_ROOT,
        steps: resolveCiSteps({ steps: ['lint'] }),
        uid: UID,
        gid: GID,
      }),
    );

    expect(script).toContain('npm run lint');
    expect(script).not.toContain('npm ci');
    expect(script).not.toContain('npm run typecheck');
    expect(script).not.toContain('npm run test:e2e');
  });
});

describe('ciInnerScript', () => {
  it('installs only when node_modules is missing or the lock marker differs', () => {
    const script = ciInnerScript(['install'], { lockHash: LOCK_HASH });

    expect(script).toContain('[ ! -d /work/node_modules ]');
    expect(script).toContain(`/work/${LOCK_MARKER}`);
    expect(script).toContain(`!= "${LOCK_HASH}"`);
    expect(script).toContain('npm ci --no-audit --no-fund');
    expect(script).toContain(`printf '%s\\n' "${LOCK_HASH}"`);
  });

  it('requires the lock hash when the install step is selected', () => {
    expect(() => ciInnerScript(['install'], { lockHash: null })).toThrow(
      /sha256 package-lock hash/,
    );
    expect(ciInnerScript(['typecheck'], { lockHash: null })).not.toContain('npm ci');
  });
});

describe('packageLockHash', () => {
  it('hashes the bytes of package-lock.json deterministically', () => {
    const readFile = () => Buffer.from('{"lockfileVersion":3}\n');

    expect(packageLockHash({ repoRoot: REPO_ROOT, readFile })).toBe(
      packageLockHash({ repoRoot: REPO_ROOT, readFile }),
    );
    expect(packageLockHash({ repoRoot: REPO_ROOT, readFile })).toMatch(
      /^[0-9a-f]{64}$/,
    );
    expect(
      packageLockHash({ repoRoot: REPO_ROOT, readFile: () => Buffer.from('other') }),
    ).not.toBe(packageLockHash({ repoRoot: REPO_ROOT, readFile }));
  });

  it('reports a missing lockfile readably', () => {
    expect(() =>
      packageLockHash({
        repoRoot: REPO_ROOT,
        readFile: () => {
          throw new Error('ENOENT: no such file');
        },
      }),
    ).toThrow(/Cannot read .*package-lock\.json.*ENOENT/);
  });
});

describe('formatCiCommand', () => {
  it('quotes the bash script so the dry run stays copy-pasteable', () => {
    const command = formatCiCommand('docker', [
      'run',
      '--user',
      '1000:1000',
      'bash',
      '-c',
      'set -euo pipefail\nnpm run lint',
    ]);

    expect(command).toContain('--user 1000:1000');
    expect(command).toContain("'set -euo pipefail\nnpm run lint'");
  });
});

describe('runCiContainer', () => {
  it('propagates a non-zero container exit code', async () => {
    const spawn = createSpawnStub(7);
    const sync = createSpawnSyncStub();

    const code = await runCiContainer({
      argv: [],
      repoRoot: REPO_ROOT,
      spawn: spawn.spawn,
      spawnSync: sync.spawnSync,
      getuid: () => UID,
      getgid: () => GID,
      readFile: () => Buffer.from('lockfile'),
    });

    expect(code).toBe(7);
    expect(spawn.calls).toHaveLength(1);
    expect(spawn.calls[0]?.command).toBe('docker');
    expect(spawn.calls[0]?.options).toEqual({ stdio: 'inherit' });
    expect(spawn.calls[0]?.args[spawn.calls[0].args.indexOf('--user') + 1]).toBe(
      `${UID}:${GID}`,
    );
  });

  it('returns 0 for a successful run', async () => {
    const spawn = createSpawnStub(0);
    const sync = createSpawnSyncStub();

    await expect(
      runCiContainer({
        argv: ['--steps', 'typecheck'],
        repoRoot: REPO_ROOT,
        spawn: spawn.spawn,
        spawnSync: sync.spawnSync,
        getuid: () => UID,
        getgid: () => GID,
        readFile: () => Buffer.from('lockfile'),
      }),
    ).resolves.toBe(0);
    expect(spawn.calls).toHaveLength(1);
  });

  it('prints the argv and never spawns on --dry-run', async () => {
    const printed: string[] = [];

    const code = await runCiContainer({
      argv: ['--dry-run'],
      repoRoot: REPO_ROOT,
      spawn: forbiddenSpawn(),
      spawnSync: forbiddenSpawnSync(),
      getuid: () => UID,
      getgid: () => GID,
      readFile: () => Buffer.from('lockfile'),
      logger: {
        log: (...args: unknown[]) => {
          printed.push(args.map(String).join(' '));
        },
      },
    });

    const command = printed.join('\n');
    expect(code).toBe(0);
    expect(command).toContain(`--user ${UID}:${GID}`);
    expect(command).not.toContain('--user 0');
    expect(command).toContain('--ipc host');
    expect(command).toContain('--platform linux/amd64');
    expect(command).toContain(`-v ${REPO_ROOT}:/work`);
    expect(command).toContain(PINNED_IMAGE);
  });

  it('refuses to print an argv for uid 0', async () => {
    await expect(
      runCiContainer({
        argv: ['--dry-run'],
        repoRoot: REPO_ROOT,
        spawn: forbiddenSpawn(),
        spawnSync: forbiddenSpawnSync(),
        getuid: () => 0,
        getgid: () => 0,
        readFile: () => Buffer.from('lockfile'),
      }),
    ).rejects.toThrow(/Refusing to run container CI steps as root/);
  });

  it('reports an unavailable Docker CLI before spawning', async () => {
    const spawn = createSpawnStub();
    const sync = createSpawnSyncStub({
      infoError: Object.assign(new Error('spawnSync docker ENOENT'), {
        code: 'ENOENT',
      }),
    });

    await expect(
      runCiContainer({
        argv: ['--steps', 'typecheck'],
        repoRoot: REPO_ROOT,
        spawn: spawn.spawn,
        spawnSync: sync.spawnSync,
        getuid: () => UID,
        getgid: () => GID,
        readFile: () => Buffer.from('lockfile'),
      }),
    ).rejects.toThrow(/Docker CLI was not found/);
    expect(spawn.calls).toHaveLength(0);
  });

  it('reports an unreachable Docker daemon with the probe stderr detail', async () => {
    const spawn = createSpawnStub();
    const sync = createSpawnSyncStub({
      infoStatus: 1,
      infoStderr: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock',
    });

    await expect(
      runCiWith({
        argv: ['--steps', 'typecheck'],
        spawn: spawn.spawn,
        spawnSync: sync.spawnSync,
      }),
    ).rejects.toThrow(
      /Docker daemon is not reachable \(docker info exited with 1\): Cannot connect to the Docker daemon/,
    );
    expect(spawn.calls).toHaveLength(0);
  });

  it('reports a Docker spawn failure other than ENOENT readably', async () => {
    const spawn = createSpawnStub();
    const sync = createSpawnSyncStub({
      infoError: Object.assign(new Error('spawnSync docker EACCES'), {
        code: 'EACCES',
      }),
    });

    await expect(
      runCiWith({
        argv: ['--steps', 'typecheck'],
        spawn: spawn.spawn,
        spawnSync: sync.spawnSync,
      }),
    ).rejects.toThrow(/Docker is not available: spawnSync docker EACCES/);
    expect(spawn.calls).toHaveLength(0);
  });

  it('runs the pinned image when it is not cached locally yet', async () => {
    const spawn = createSpawnStub(0);
    const sync = createSpawnSyncStub({
      inspectStatus: 1,
      inspectStderr: 'No such image: mcr.microsoft.com/playwright',
    });

    await expect(
      runCiWith({
        argv: ['--steps', 'typecheck'],
        spawn: spawn.spawn,
        spawnSync: sync.spawnSync,
      }),
    ).resolves.toBe(0);
    expect(spawn.calls).toHaveLength(1);
    expect(spawn.calls[0]?.args).toContain(PINNED_IMAGE);
  });

  it('reports an unreadable pinned image inspect readably', async () => {
    const spawn = createSpawnStub();
    const sync = createSpawnSyncStub({
      inspectError: Object.assign(new Error('spawnSync docker EACCES'), {
        code: 'EACCES',
      }),
    });

    await expect(
      runCiWith({
        argv: ['--steps', 'typecheck'],
        spawn: spawn.spawn,
        spawnSync: sync.spawnSync,
      }),
    ).rejects.toThrow(/Cannot inspect the pinned CI image .*spawnSync docker EACCES/);
    expect(spawn.calls).toHaveLength(0);
  });

  it('rejects a pinned image cached for another platform', async () => {
    const spawn = createSpawnStub();
    const sync = createSpawnSyncStub({ platform: 'linux/arm64' });

    await expect(
      runCiContainer({
        argv: ['--steps', 'typecheck'],
        repoRoot: REPO_ROOT,
        spawn: spawn.spawn,
        spawnSync: sync.spawnSync,
        getuid: () => UID,
        getgid: () => GID,
        readFile: () => Buffer.from('lockfile'),
      }),
    ).rejects.toThrow(/linux\/arm64.*linux\/amd64/s);
    expect(spawn.calls).toHaveLength(0);
  });

  it('rejects an unknown --steps value before Docker is touched', async () => {
    const spawn = createSpawnStub();

    await expect(
      runCiContainer({
        argv: ['--steps', 'deploy'],
        repoRoot: REPO_ROOT,
        spawn: spawn.spawn,
        spawnSync: forbiddenSpawnSync(),
        getuid: () => UID,
        getgid: () => GID,
        readFile: () => Buffer.from('lockfile'),
      }),
    ).rejects.toThrow(/Unknown CI step "deploy"/);
    expect(spawn.calls).toHaveLength(0);
    expect(CI_STEP_NAMES).toContain('test:unit');
  });
});

describe('runDockerContainer', () => {
  it('rejects when the docker child cannot start asynchronously', async () => {
    const spawn = createScriptedSpawnStub({
      emitError: new Error('spawn docker EACCES'),
    });

    await expect(
      runDockerContainer({ args: ['run'], spawn: spawn.spawn }),
    ).rejects.toThrow(/Cannot start docker: spawn docker EACCES/);
  });

  it('treats a signal-killed child as a failed exit, never success', async () => {
    const spawn = createScriptedSpawnStub({ exitCode: null, signal: 'SIGTERM' });

    await expect(
      runDockerContainer({ args: ['run'], spawn: spawn.spawn }),
    ).resolves.toBe(1);
  });

  it('rejects when the docker spawn throws synchronously', async () => {
    const spawn = createScriptedSpawnStub({
      throwError: new Error('spawn docker EACCES'),
    });

    await expect(
      runDockerContainer({ args: ['run'], spawn: spawn.spawn }),
    ).rejects.toThrow(/Cannot start docker: spawn docker EACCES/);
  });
});

describe('CLI entry', () => {
  it('maps a rejected run to exit code 1 with the readable error', () => {
    const result = runCli(['--steps', 'deploy']);

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Unknown CI step "deploy"');
    expect(result.stdout).toBe('');
  });

  it('prints the dry-run argv and exits 0 for the caller identity', () => {
    const result = runCli(['--dry-run']);
    const getuid = process.getuid;
    const getgid = process.getgid;

    expect(result.error).toBeUndefined();
    if (typeof getuid !== 'function' || typeof getgid !== 'function') {
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('POSIX caller identity');
      return;
    }
    const uid = getuid();
    if (uid === 0) {
      // CI runs the unit tests inside the Playwright container as root; the
      // entry must refuse before it could print a uid 0 argv.
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Refusing to run container CI steps as root');
      return;
    }
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('docker run');
    expect(result.stdout).toContain(`--user ${uid}:${getgid()}`);
  });
});
