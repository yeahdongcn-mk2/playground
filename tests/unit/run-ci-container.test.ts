import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse as parseYaml } from 'yaml';
import {
  CAPTURE_PLATFORM,
  PLAYWRIGHT_IMAGE_PIN,
  PLAYWRIGHT_IMAGE_REPOSITORY,
} from '../../scripts/lib/capture-env.mjs';
import { pinnedImageReference } from '../../scripts/lib/container-run.mjs';
import {
  CI_PRE_COMMIT_SOURCE_DIR,
  PRE_COMMIT_INSTALL_FAILURE_MESSAGE,
  buildPreCommitInstallCommand,
} from '../../scripts/lib/precommit-bootstrap.mjs';
import {
  CI_DEFAULT_STEP_NAMES,
  CI_E2E_STEP,
  CI_STEPS,
  CI_STEP_NAMES,
  buildCiDockerArgs,
  ciInnerScript,
  currentCallerIdentity,
  formatCiCommand,
  packageLockHash,
  parseCiArgs,
  resolveCiSteps,
  resolveGitCommonDir,
  resolveGitMounts,
  runCiContainer,
  runDockerContainer,
} from '../../scripts/run-ci-container.mjs';
import type {
  CiLogger,
  CiSpawn,
  CiSpawnChild,
  CiSpawnSync,
  CiSpawnSyncResult,
} from '../../scripts/run-ci-container.mjs';
import type { ContainerMount } from '../../scripts/lib/container-run.mjs';

const PROJECT_ROOT = fileURLToPath(new URL('../..', import.meta.url));
/**
 * Existing argv tests used a fictional worktree path. The real project root is
 * a valid repository with the default offline pre-commit source, so source
 * verification can run against real files while every assertion still keys off
 * this one constant.
 */
const REPO_ROOT = resolve(PROJECT_ROOT);
const CLI_SCRIPT = fileURLToPath(
  new URL('../../scripts/run-ci-container.mjs', import.meta.url),
);
const CI_WORKFLOW_PATH = join(PROJECT_ROOT, '.github', 'workflows', 'ci.yml');
const PACKAGE_JSON_PATH = join(PROJECT_ROOT, 'package.json');
/** The exact CLI the remote verify job's "Pages build check" step runs. */
const PAGES_BUILD_CHECK_COMMAND = 'node scripts/check-pages-build.mjs --dist dist';
/** Vitest JSON report reused by verify:doc-counts; test-results/ is gitignored. */
const VITEST_REPORT = '/work/test-results/vitest-report.json';
const UNIT_TEST_COMMAND = `npm run test:unit -- --reporter=default --reporter=json --outputFile=${VITEST_REPORT}`;
const DOC_COUNTS_COMMAND = `npm run verify:doc-counts -- --report ${VITEST_REPORT}`;
const DOC_DIMS_COMMAND = 'npm run verify:screenshots:doc-dims';
const SHA256_COMMAND = 'npm run verify:screenshots:sha256';
const WEBKIT_COMMAND = 'npm run verify:screenshots:webkit';
const BUDGET_DOCS_WRITE_COMMAND = 'npm run budget:docs:write';
const SCORE_COMMAND = 'npm run score';
const E2E_STEP_COMMAND = 'npm run test:e2e';
const E2E_FLAKES_COMMAND = 'node scripts/check-e2e-flakes.mjs';
/** The exact pre-commit version both the remote and local entries install. */
const PRE_COMMIT_VERSION = '4.7.0';
/** The default offline source path inside the container. */
const DEFAULT_PRE_COMMIT_SOURCE_DIR = '/work/scripts/precommit';
/** pip bootstrap + user-site install from the verified local source only. */
const PRE_COMMIT_INSTALL_COMMAND = buildPreCommitInstallCommand({
  sourceDir: DEFAULT_PRE_COMMIT_SOURCE_DIR,
});
/** The all-files run the remote "Run pre-commit checks" step performs. */
const PRE_COMMIT_RUN_COMMAND =
  '/tmp/.local/bin/pre-commit run --all-files --show-diff-on-failure';
/** The remote step runs the bare binary because pip puts it on PATH. */
const REMOTE_PRE_COMMIT_RUN_COMMAND =
  'pre-commit run --all-files --show-diff-on-failure';
/** The npm command lines the default inner script runs, in execution order. */
const DEFAULT_NPM_COMMANDS = [
  'npm ci --no-audit --no-fund',
  'npm run typecheck',
  'npm run lint',
  UNIT_TEST_COMMAND,
  DOC_COUNTS_COMMAND,
  DOC_DIMS_COMMAND,
  SHA256_COMMAND,
  WEBKIT_COMMAND,
  'npm run build',
  'npm run check:pages-build',
  'npm run check:pwa',
  'npm run check:budget',
  BUDGET_DOCS_WRITE_COMMAND,
  'npm run check:budget-docs',
  'npm run check:score-baseline',
  SCORE_COMMAND,
] as const;
const UID = 1000;
const GID = 1000;
const LOCK_HASH = 'a'.repeat(64);
const PINNED_IMAGE = `${PLAYWRIGHT_IMAGE_REPOSITORY}:${PLAYWRIGHT_IMAGE_PIN.tag}@${PLAYWRIGHT_IMAGE_PIN.digest}`;
const LOCK_MARKER = 'node_modules/.capture-package-lock-hash';

/**
 * Explicit budget for every case in this file.
 *
 * The CLI entry cases spawn `scripts/run-ci-container.mjs` synchronously with
 * a 30s child-process timeout. On a host running several container CI jobs at
 * once, Node startup plus module loading can exceed Vitest's 5000ms default
 * even when the CLI exits normally. The file-level budget stays above the
 * subprocess timeout; assertions, case counts and the spawnSync timeout are
 * unchanged.
 */
const RUN_CI_CONTAINER_TEST_TIMEOUT_MS = 60_000;
vi.setConfig({ testTimeout: RUN_CI_CONTAINER_TEST_TIMEOUT_MS });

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
  gitCommonDir = join(REPO_ROOT, '.git'),
  gitError,
  gitStatus,
  gitStderr = '',
  infoError,
  infoStatus,
  infoStderr = '',
  inspectError,
  inspectStatus,
  inspectStderr = '',
}: {
  platform?: string;
  gitCommonDir?: string;
  gitError?: NodeJS.ErrnoException;
  gitStatus?: number;
  gitStderr?: string;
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
    if (command === 'git') {
      // Every rev-parse form resolves to the same configured common dir; the
      // fallback-order tests use their own seam.
      if (gitError !== undefined) {
        return { error: gitError };
      }
      if (gitStatus !== undefined) {
        return { status: gitStatus, stdout: '', stderr: gitStderr };
      }
      return { status: 0, stdout: `${gitCommonDir}\n`, stderr: '' };
    }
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

/**
 * Allow the host `git rev-parse` probe a dry run needs to print the argv, but
 * fail if the dry run reaches the Docker preflight.
 */
function gitProbeSpawnSync(commonDir = join(REPO_ROOT, '.git')): CiSpawnSync {
  return (command, args): CiSpawnSyncResult => {
    if (command === 'git') {
      return { status: 0, stdout: `${commonDir}\n`, stderr: '' };
    }
    throw new Error(
      `spawnSync must not touch Docker during --dry-run: ${command} ${args.join(' ')}`,
    );
  };
}

function commandScript(args: readonly string[]): string {
  const imageIndex = args.indexOf(PINNED_IMAGE);
  expect(imageIndex).toBeGreaterThan(-1);
  const command = args.slice(imageIndex + 1);
  expect(command.slice(0, -1)).toEqual(['bash', '-e', '-u', '-o', 'pipefail', '-c']);
  return command.at(-1) ?? '';
}

interface CiWorkflowStep {
  readonly name?: string;
  readonly run?: string;
}

/** The ordered `run` commands of the tracked `verify` job in ci.yml. */
function verifyRunCommands(): string[] {
  const workflow = parseYaml(readFileSync(CI_WORKFLOW_PATH, 'utf8')) as {
    jobs?: { verify?: { steps?: readonly CiWorkflowStep[] } };
  };
  return (workflow.jobs?.verify?.steps ?? [])
    .map((step) => (step.run ?? '').trim())
    .filter((command) => command !== '');
}

/** The npm scripts package.json declares. */
function packageScripts(): Record<string, string> {
  const manifest = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf8')) as {
    scripts?: Record<string, string>;
  };
  return manifest.scripts ?? {};
}

interface RunCiWithStubOptions {
  readonly argv?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly spawn: CiSpawn;
  readonly spawnSync: CiSpawnSync;
  readonly getuid?: () => number;
  readonly getgid?: () => number;
  readonly logger?: CiLogger;
}

/** Run the entry with the test's repo root, identity and lockfile seams. */
function runCiWith({
  argv = ['--steps', 'typecheck'],
  env = {},
  spawn,
  spawnSync,
  getuid = () => UID,
  getgid = () => GID,
  logger,
}: RunCiWithStubOptions): Promise<number> {
  return runCiContainer({
    argv,
    repoRoot: REPO_ROOT,
    env,
    spawn,
    spawnSync,
    getuid,
    getgid,
    readFile: () => Buffer.from('lockfile'),
    logger,
  });
}

interface CliResult {
  readonly status: number | null;
  readonly error: Error | undefined;
  readonly stdout: string;
  readonly stderr: string;
}

interface RunCliOptions {
  readonly env?: NodeJS.ProcessEnv;
  /** Extra module loaded before the CLI, used to script the caller identity. */
  readonly preload?: string;
}

/** Execute the real entry file as a child process. */
function runCli(
  args: readonly string[],
  { env = process.env, preload }: RunCliOptions = {},
): CliResult {
  const nodeArgs = preload === undefined ? [CLI_SCRIPT] : ['--import', preload, CLI_SCRIPT];
  const result = spawnSync(process.execPath, [...nodeArgs, ...args], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    env,
  });
  return {
    status: result.status,
    error: result.error,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

interface FakeDocker {
  readonly binDir: string;
  readonly logPath: string;
  readonly preloadPath: string;
  readonly cleanup: () => void;
}

/** Caller identity forced by the preload; differs from the local uid here. */
const LOCAL_TEST_UID = typeof process.getuid === 'function' ? process.getuid() : 0;
const PRELOAD_UID = LOCAL_TEST_UID === 4242 ? 4243 : 4242;
const PRELOAD_GID = 4242;

/**
 * A fake `docker` on PATH that answers the two preflight probes and exits the
 * `run` call with `runExitCode`; the log records `info`, `image` and the run's
 * `--user` value.
 *
 * `preloadPath` forces the caller identity the CLI reads to a non-root uid/gid:
 * the CI verify job runs these tests as root, and the real CLI must refuse root
 * before Docker is touched, so overriding the identity is the only way to make
 * the exit-code path reachable in both environments. The identity also differs
 * from the local developer uid, and the test asserts it reaches
 * `docker run --user`, so a preload that silently stopped working cannot pass.
 */
function createFakeDocker(runExitCode: number): FakeDocker {
  const root = mkdtempSync(join(tmpdir(), 'run-ci-container-'));
  const binDir = join(root, 'bin');
  const logPath = join(root, 'docker-calls.log');
  const preloadPath = join(root, 'non-root-identity.mjs');
  mkdirSync(binDir);
  writeFileSync(
    join(binDir, 'docker'),
    [
      '#!/bin/sh',
      'command_name="$1"',
      'if [ -n "${FAKE_DOCKER_LOG:-}" ]; then',
      '  case "$command_name" in',
      '    info) printf \'%s\\n\' "info" >> "$FAKE_DOCKER_LOG" ;;',
      '    image) printf \'%s\\n\' "image" >> "$FAKE_DOCKER_LOG" ;;',
      '    run)',
      '      user="missing"',
      '      previous=""',
      '      shift',
      '      for argument in "$@"; do',
      '        if [ "$previous" = "--user" ]; then user="$argument"; fi',
      '        previous="$argument"',
      '      done',
      '      printf \'run user=%s\\n\' "$user" >> "$FAKE_DOCKER_LOG"',
      '      ;;',
      '  esac',
      'fi',
      'if [ "$command_name" = "info" ]; then exit 0; fi',
      'if [ "$command_name" = "image" ] && [ "$2" = "inspect" ]; then',
      '  printf \'%s\\n\' "linux/amd64"',
      '  exit 0',
      'fi',
      `if [ "$command_name" = "run" ]; then exit ${runExitCode}; fi`,
      'exit 1',
      '',
    ].join('\n'),
  );
  chmodSync(join(binDir, 'docker'), 0o755);
  writeFileSync(
    preloadPath,
    `process.getuid = () => ${PRELOAD_UID};\n` +
      `process.getgid = () => ${PRELOAD_GID};\n`,
  );
  return {
    binDir,
    logPath,
    preloadPath,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(prefix = 'run-ci-container-precommit-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const FIXTURE_PRE_COMMIT_FILES: Record<string, string> = {
  'get-pip.py': '# offline get-pip.py fixture\n',
  'wheelhouse/pre_commit-4.7.0-py3-none-any.whl': 'pre-commit wheel fixture\n',
};

/**
 * Write a minimal manifest-verified offline source under `dir`. With
 * `tamper`, get-pip.py differs from the hashes recorded in the manifest.
 * `unlistedWheels` adds wheel files to `wheelhouse/` that the manifest omits.
 */
function writePreCommitSource(
  dir: string,
  {
    tamper = false,
    unlistedWheels = [],
  }: { tamper?: boolean; unlistedWheels?: readonly string[] } = {},
): string {
  for (const [relativePath, contents] of Object.entries(FIXTURE_PRE_COMMIT_FILES)) {
    const filePath = join(dir, ...relativePath.split('/'));
    mkdirSync(join(filePath, '..'), { recursive: true });
    writeFileSync(filePath, contents);
  }
  const manifest = {
    preCommitVersion: PRE_COMMIT_VERSION,
    files: Object.entries(FIXTURE_PRE_COMMIT_FILES).map(([path, contents]) => ({
      path,
      sha256: createHash('sha256').update(contents).digest('hex'),
    })),
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  if (tamper) {
    writeFileSync(join(dir, 'get-pip.py'), 'tampered get-pip.py\n');
  }
  for (const wheel of unlistedWheels) {
    writeFileSync(join(dir, 'wheelhouse', wheel), 'unlisted wheel fixture\n');
  }
  return dir;
}

function gitSpawnSyncFor(commonDir: string): CiSpawnSync {
  return (command) => {
    if (command === 'git') {
      return { status: 0, stdout: `${commonDir}\n`, stderr: '' };
    }
    throw new Error(`spawnSync must not touch Docker during --dry-run: ${command}`);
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
  it('runs pre-commit, typecheck, lint, unit tests, the report gates, build and the dist gates by default', () => {
    expect(resolveCiSteps()).toEqual([
      'install',
      'install:pre-commit',
      'pre-commit',
      'typecheck',
      'lint',
      'test:unit',
      'verify:doc-counts',
      'verify:screenshots:doc-dims',
      'verify:screenshots:sha256',
      'verify:screenshots:webkit',
      'build',
      'check:pages-build',
      'check:pwa',
      'check:budget',
      'budget:docs:write',
      'check:budget-docs',
      'check:score-baseline',
      'score',
    ]);
    expect(CI_STEPS['budget:docs:write']).toBe('budget:docs:write');
    expect(CI_STEP_NAMES).toContain('budget:docs:write');
    // Issue #2307: budget:docs:write is a preparation prerequisite of the two
    // budget gates, so the default run generates the working-tree budget
    // documents after build and before check:budget-docs.
    const defaultSteps = resolveCiSteps();
    const buildIndex = defaultSteps.indexOf('build');
    const generateIndex = defaultSteps.indexOf('budget:docs:write');
    const budgetDocsIndex = defaultSteps.indexOf('check:budget-docs');
    expect(generateIndex).toBeGreaterThan(buildIndex);
    expect(generateIndex).toBeLessThan(budgetDocsIndex);
    expect(
      CI_DEFAULT_STEP_NAMES.every((step) => defaultSteps.includes(step)),
      'the resolved default run keeps every documented default step',
    ).toBe(true);
  });

  it('appends the e2e run and its flake gate only when asked', () => {
    expect(resolveCiSteps({ e2e: true })).toEqual([
      ...resolveCiSteps(),
      CI_E2E_STEP,
      'check:e2e-flakes',
    ]);
    expect(resolveCiSteps()).not.toContain(CI_E2E_STEP);
    expect(resolveCiSteps()).not.toContain('check:e2e-flakes');
  });

  it('runs only the requested steps in canonical order', () => {
    expect(resolveCiSteps({ steps: ['build', 'lint', 'typecheck'] })).toEqual([
      'typecheck',
      'lint',
      'build',
    ]);
    expect(resolveCiSteps({ steps: ['unit'] })).toEqual(['test:unit']);
    expect(resolveCiSteps({ steps: ['score', 'build'] })).toEqual(['build', 'score']);
  });

  it('adds the report producer when an explicit selection only names the consumer', () => {
    expect(resolveCiSteps({ steps: ['verify:doc-counts'] })).toEqual([
      'test:unit',
      'verify:doc-counts',
    ]);
    expect(
      resolveCiSteps({
        steps: ['verify:screenshots:sha256', 'verify:doc-counts', 'test:unit'],
      }),
    ).toEqual(['test:unit', 'verify:doc-counts', 'verify:screenshots:sha256']);
    // The flake gate reads the report of an existing run, so it is not
    // widened into a full e2e run; its CLI reports a missing report itself.
    expect(resolveCiSteps({ steps: ['check:e2e-flakes'] })).toEqual([
      'check:e2e-flakes',
    ]);

    // Issue #2307: both budget gates read workspaces produced by
    // budget:docs:write, so an explicit selection adds that preparation step
    // first and keeps the existing gate commands and order unchanged.
    expect(resolveCiSteps({ steps: ['check:budget-docs'] })).toEqual([
      'budget:docs:write',
      'check:budget-docs',
    ]);
    expect(resolveCiSteps({ steps: ['check:score-baseline'] })).toEqual([
      'budget:docs:write',
      'check:score-baseline',
    ]);
  });

  it('adds the pre-commit installer when an explicit selection only names the run step', () => {
    expect(resolveCiSteps({ steps: ['pre-commit'] })).toEqual([
      'install:pre-commit',
      'pre-commit',
    ]);
    // The installer can still be selected on its own.
    expect(resolveCiSteps({ steps: ['install:pre-commit'] })).toEqual([
      'install:pre-commit',
    ]);
    // Selecting the run step through the canonical order keeps the installer
    // ahead of it even when another step is requested too.
    expect(resolveCiSteps({ steps: ['typecheck', 'pre-commit'] })).toEqual([
      'install:pre-commit',
      'pre-commit',
      'typecheck',
    ]);
  });

  it('accepts the e2e alias and emits the canonical e2e script', () => {
    expect(resolveCiSteps({ steps: ['e2e'] })).toEqual([CI_E2E_STEP]);

    const script = commandScript(
      buildCiDockerArgs({
        repoRoot: REPO_ROOT,
        steps: resolveCiSteps({ steps: ['e2e'] }),
        uid: UID,
        gid: GID,
      }),
    );

    expect(script).toContain(E2E_STEP_COMMAND);
    expect(script).not.toContain(E2E_FLAKES_COMMAND);
  });

  it('rejects an unknown step name with the valid list', () => {
    expect(() => resolveCiSteps({ steps: ['deploy'] })).toThrow(
      /Unknown CI step "deploy".*install, install:pre-commit, pre-commit, typecheck, lint, test:unit, verify:doc-counts, verify:screenshots:doc-dims, verify:screenshots:sha256, verify:screenshots:webkit, build, check:pages-build, check:pwa, check:budget, budget:docs:write, check:budget-docs, check:score-baseline, score, test:e2e, check:e2e-flakes/,
    );
  });

  it('registers verify:screenshots:webkit as a selectable step between sha256 and build', () => {
    expect(CI_STEPS['verify:screenshots:webkit']).toBe('verify:screenshots:webkit');
    expect(CI_STEP_NAMES).toContain('verify:screenshots:webkit');

    const sha256 = CI_DEFAULT_STEP_NAMES.indexOf('verify:screenshots:sha256');
    const webkit = CI_DEFAULT_STEP_NAMES.indexOf('verify:screenshots:webkit');
    const build = CI_DEFAULT_STEP_NAMES.indexOf('build');
    expect(webkit, 'CI_DEFAULT_STEP_NAMES should include verify:screenshots:webkit').toBeGreaterThan(
      -1,
    );
    expect(webkit).toBe(sha256 + 1);
    expect(build).toBe(webkit + 1);

    expect(resolveCiSteps({ steps: ['verify:screenshots:webkit'] })).toEqual([
      'verify:screenshots:webkit',
    ]);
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

describe('resolveGitCommonDir / resolveGitMounts', () => {
  const NORMAL_GIT_DIR = join(REPO_ROOT, '.git');
  const LINKED_COMMON_DIR = '/home/tester/repo/.git';

  it('resolves the absolute common dir with the preferred rev-parse form', () => {
    const sync = createSpawnSyncStub({ gitCommonDir: LINKED_COMMON_DIR });

    expect(
      resolveGitCommonDir({ repoRoot: REPO_ROOT, spawnSync: sync.spawnSync }),
    ).toEqual({ commonDir: LINKED_COMMON_DIR, error: null });
    expect(sync.calls).toEqual([
      {
        command: 'git',
        args: [
          '-C',
          REPO_ROOT,
          'rev-parse',
          '--path-format=absolute',
          '--git-common-dir',
        ],
      },
    ]);
  });

  it('adds no mount when the common dir lives inside the worktree', () => {
    const sync = createSpawnSyncStub({ gitCommonDir: NORMAL_GIT_DIR });

    expect(
      resolveGitMounts({
        repoRoot: REPO_ROOT,
        spawnSync: sync.spawnSync,
        logger: { log: () => {} },
      }),
    ).toEqual([]);
  });

  it('mounts an outside common dir read-only at its host absolute path', () => {
    const sync = createSpawnSyncStub({ gitCommonDir: LINKED_COMMON_DIR });
    const mounts: ContainerMount[] = resolveGitMounts({
      repoRoot: REPO_ROOT,
      spawnSync: sync.spawnSync,
      logger: { log: () => {} },
    });

    expect(mounts).toEqual([
      { source: LINKED_COMMON_DIR, target: LINKED_COMMON_DIR },
    ]);
  });

  it('falls back to --absolute-git-dir and its commondir file on older git', () => {
    const calls: string[] = [];
    const gitDir = `${LINKED_COMMON_DIR}/worktrees/wt`;
    const spawnSync: CiSpawnSync = (_command, args): CiSpawnSyncResult => {
      const form = args.slice(2).join(' ');
      calls.push(form);
      if (form === 'rev-parse --path-format=absolute --git-common-dir') {
        return { status: 129, stdout: '', stderr: 'error: unknown option' };
      }
      if (form === 'rev-parse --git-common-dir') {
        return { status: 129, stdout: '', stderr: 'error: unknown option' };
      }
      if (form === 'rev-parse --absolute-git-dir') {
        return { status: 0, stdout: `${gitDir}\n`, stderr: '' };
      }
      return { status: 1, stdout: '', stderr: 'unexpected git call' };
    };

    const resolved = resolveGitCommonDir({
      repoRoot: REPO_ROOT,
      spawnSync,
      readFile: (path) => {
        expect(path).toBe(`${gitDir}/commondir`);
        return '../..\n';
      },
    });

    expect(resolved).toEqual({ commonDir: LINKED_COMMON_DIR, error: null });
    expect(calls).toEqual([
      'rev-parse --path-format=absolute --git-common-dir',
      'rev-parse --git-common-dir',
      'rev-parse --absolute-git-dir',
    ]);
  });

  it('resolves plain --git-common-dir output against repoRoot on older git', () => {
    const spawnSync: CiSpawnSync = (_command, args): CiSpawnSyncResult => {
      const form = args.slice(2).join(' ');
      if (form === 'rev-parse --path-format=absolute --git-common-dir') {
        return { status: 129, stdout: '', stderr: 'error: unknown option' };
      }
      if (form === 'rev-parse --git-common-dir') {
        return { status: 0, stdout: '.git\n', stderr: '' };
      }
      return { status: 1, stdout: '', stderr: 'unexpected git call' };
    };

    expect(resolveGitCommonDir({ repoRoot: REPO_ROOT, spawnSync })).toEqual({
      commonDir: join(REPO_ROOT, '.git'),
      error: null,
    });
  });

  it('uses the git dir when a normal clone has no commondir file', () => {
    const gitDir = join(REPO_ROOT, '.git');
    const spawnSync: CiSpawnSync = (_command, args): CiSpawnSyncResult => {
      if (args.slice(2).join(' ') === 'rev-parse --absolute-git-dir') {
        return { status: 0, stdout: `${gitDir}\n`, stderr: '' };
      }
      return { status: 1, stdout: '', stderr: 'not supported' };
    };

    expect(
      resolveGitCommonDir({
        repoRoot: REPO_ROOT,
        spawnSync,
        readFile: () => {
          throw Object.assign(new Error('ENOENT: no such file'), {
            code: 'ENOENT',
          });
        },
      }),
    ).toEqual({ commonDir: gitDir, error: null });
  });

  it('reports an unreadable commondir file readably', () => {
    const gitDir = join(REPO_ROOT, '.git', 'worktrees', 'wt');
    const spawnSync: CiSpawnSync = (_command, args): CiSpawnSyncResult => {
      if (args.slice(2).join(' ') === 'rev-parse --absolute-git-dir') {
        return { status: 0, stdout: `${gitDir}\n`, stderr: '' };
      }
      return { status: 1, stdout: '', stderr: 'not supported' };
    };

    expect(
      resolveGitCommonDir({
        repoRoot: REPO_ROOT,
        spawnSync,
        readFile: () => {
          throw Object.assign(new Error('EACCES: permission denied'), {
            code: 'EACCES',
          });
        },
      }),
    ).toEqual({
      commonDir: null,
      error: `Cannot read ${join(gitDir, 'commondir')}: EACCES: permission denied`,
    });
  });

  it('does not treat a same-prefix sibling as inside the worktree', () => {
    const sibling = `${REPO_ROOT}-other/.git`;
    const sync = createSpawnSyncStub({ gitCommonDir: sibling });

    expect(
      resolveGitMounts({
        repoRoot: REPO_ROOT,
        spawnSync: sync.spawnSync,
        logger: { log: () => {} },
      }),
    ).toEqual([{ source: sibling, target: sibling }]);
  });

  it('does not treat a parent-directory escape as inside the worktree', () => {
    const escaping = resolve(REPO_ROOT, '..', 'shared', '.git');
    const sync = createSpawnSyncStub({ gitCommonDir: escaping });

    expect(
      resolveGitMounts({
        repoRoot: REPO_ROOT,
        spawnSync: sync.spawnSync,
        logger: { log: () => {} },
      }),
    ).toEqual([{ source: escaping, target: escaping }]);
  });

  it('warns readably and returns no mount when git cannot be resolved', () => {
    const sync = createSpawnSyncStub({
      gitStatus: 128,
      gitStderr: 'fatal: not a git repository (or any parent up to mount point /work)',
    });
    const warnings: string[] = [];

    expect(
      resolveGitMounts({
        repoRoot: REPO_ROOT,
        spawnSync: sync.spawnSync,
        logger: {
          log: () => {},
          warn: (...args: unknown[]) => {
            warnings.push(args.map(String).join(' '));
          },
        },
      }),
    ).toEqual([]);
    expect(warnings.join('\n')).toMatch(
      /cannot resolve the git common dir.*not a git repository/s,
    );
  });

  it('reports a missing git binary readably too', () => {
    const sync = createSpawnSyncStub({
      gitError: Object.assign(new Error('spawnSync git ENOENT'), {
        code: 'ENOENT',
      }),
    });
    const warnings: string[] = [];

    resolveGitMounts({
      repoRoot: REPO_ROOT,
      spawnSync: sync.spawnSync,
      logger: { log: () => {}, warn: (message: unknown) => warnings.push(String(message)) },
    });

    expect(warnings.join('\n')).toMatch(/spawnSync git ENOENT/);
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
    expect(args.filter((arg) => arg === '-v')).toHaveLength(1);
    expect(args.filter((arg) => arg.endsWith(':ro'))).toEqual([]);
  });

  it('passes extra read-only mounts through after the worktree mount', () => {
    const mount = {
      source: '/home/tester/repo/.git',
      target: '/home/tester/repo/.git',
    };
    const args = buildCiDockerArgs({
      repoRoot: REPO_ROOT,
      steps: ['typecheck'],
      uid: UID,
      gid: GID,
      mounts: [mount],
    });
    const worktreeMount = `${REPO_ROOT}:/work`;
    const mountAt = args.indexOf(worktreeMount);

    expect(args.slice(mountAt, mountAt + 4)).toEqual([
      worktreeMount,
      '-v',
      `${mount.source}:${mount.target}:ro`,
      '-w',
    ]);
    expect(args[args.indexOf('-w') + 1]).toBe('/work');
    expect(args).toContain(PINNED_IMAGE);
  });

  it('keeps the old argv byte-for-byte when no extra mount is needed', () => {
    const options = {
      repoRoot: REPO_ROOT,
      steps: [...CI_DEFAULT_STEP_NAMES],
      uid: UID,
      gid: GID,
      lockHash: LOCK_HASH,
    };

    expect(buildCiDockerArgs({ ...options, mounts: [] })).toEqual(
      buildCiDockerArgs(options),
    );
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
        steps: resolveCiSteps(),
        uid: UID,
        gid: GID,
        lockHash: LOCK_HASH,
      }),
    );

    expect(script).toContain('set -euo pipefail');
    expect(script).toContain('npm ci --no-audit --no-fund');
    expect(script).toContain(LOCK_HASH);
    expect(script).toContain(`/work/${LOCK_MARKER}`);

    // Every command is exactly the documented one; no `|| true` / `|| :` may
    // swallow a failing gate such as check:pages-build or verify:doc-counts.
    const npmCommandLines = script
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('npm '));
    expect(npmCommandLines).toEqual([...DEFAULT_NPM_COMMANDS]);
    expect(script).not.toMatch(/\|\|\s*(?:true|:)(?:\s|$)/);
  });

  it('installs pre-commit after npm ci and runs it before typecheck', () => {
    const script = commandScript(
      buildCiDockerArgs({
        repoRoot: REPO_ROOT,
        steps: [...CI_DEFAULT_STEP_NAMES],
        uid: UID,
        gid: GID,
        lockHash: LOCK_HASH,
      }),
    );

    const npmCiAt = script.indexOf('npm ci --no-audit --no-fund');
    const installAt = script.indexOf(PRE_COMMIT_INSTALL_COMMAND);
    const runAt = script.indexOf(PRE_COMMIT_RUN_COMMAND);
    const typecheckAt = script.indexOf('npm run typecheck');

    expect(npmCiAt).toBeGreaterThan(-1);
    expect(installAt).toBeGreaterThan(npmCiAt);
    expect(runAt).toBeGreaterThan(installAt);
    expect(typecheckAt).toBeGreaterThan(runAt);
    expect(script).toContain(`pre-commit==${PRE_COMMIT_VERSION}`);
    expect(script).toContain('--no-index');
    expect(script).toContain('--find-links /work/scripts/precommit/wheelhouse');
    expect(script).not.toContain('bootstrap.pypa.io');
    expect(script).not.toMatch(/\bcurl\b/);

    // The remote verify job installs the same pinned version and runs the same
    // all-files command; the local entry only differs by using the absolute
    // binary path because pip's user-site bin is not on PATH.
    const remote = verifyRunCommands();
    expect(
      remote.some((command) => command.includes(`pre-commit==${PRE_COMMIT_VERSION}`)),
    ).toBe(true);
    expect(remote).toContain(REMOTE_PRE_COMMIT_RUN_COMMAND);
  });

  it('documents pre-commit as a local step and WebKit as the only remote-only gate', () => {
    const source = readFileSync(CLI_SCRIPT, 'utf8');
    const header = source.slice(0, source.indexOf('*/'));

    expect(header).toContain('pre-commit run --all-files --show-diff-on-failure');
    expect(header).not.toContain('leaves pre-commit out');
    expect(header).toContain(
      'The only remote-only gate left is the WebKit narrow smoke test',
    );
    // The header describes the verified offline source and its readable stage
    // failure, matching what the installer command actually does.
    expect(header).toContain('scripts/precommit/');
    expect(header).toContain('manifest.json');
    expect(header).toContain('sha256');
    expect(header).toContain('CI_PRE_COMMIT_SOURCE_DIR');
    expect(header).toContain('read-only');
    expect(header).toContain('pre-commit==4.7.0');
    expect(header).toContain('pre-commit bootstrap/install');
  });

  it('builds the default install command offline from the verified local source', () => {
    const script = commandScript(
      buildCiDockerArgs({
        repoRoot: REPO_ROOT,
        steps: ['install:pre-commit'],
        uid: UID,
        gid: GID,
      }),
    );

    expect(script).toContain(PRE_COMMIT_INSTALL_COMMAND);
    expect(script).toContain(
      '/usr/bin/python3 /work/scripts/precommit/get-pip.py --user --break-system-packages',
    );
    expect(script).toContain(
      '/usr/bin/python3 -m pip install --user --break-system-packages ' +
        '--no-index --find-links /work/scripts/precommit/wheelhouse ' +
        `pre-commit==${PRE_COMMIT_VERSION}`,
    );
    expect(script).toContain('/tmp/.local/bin/pre-commit --version');
    expect(script).not.toContain('bootstrap.pypa.io');
    expect(script).not.toMatch(/\bcurl\b/);
    expect(script).not.toContain('https://');
    expect(script).toContain(PRE_COMMIT_INSTALL_FAILURE_MESSAGE);
  });

  it.skipIf(process.platform === 'win32')(
    'prints a readable pre-commit bootstrap error and preserves the failing exit code',
    () => {
      const root = makeTempDir();
      writeFileSync(
        join(root, 'get-pip.py'),
        [
          'import sys',
          'print("offline bootstrap failed", file=sys.stderr)',
          'sys.exit(28)',
          '',
        ].join('\n'),
      );
      const script = ciInnerScript(['install:pre-commit'], {
        preCommitSourceDir: root,
      });
      expect(script).not.toContain('bootstrap.pypa.io');
      expect(script).not.toMatch(/\bcurl\b/);

      const result = spawnSync(
        'bash',
        ['-e', '-u', '-o', 'pipefail', '-c', script],
        { encoding: 'utf8' },
      );

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(28);
      expect(result.stderr).toContain('offline bootstrap failed');
      expect(result.stderr).toContain(PRE_COMMIT_INSTALL_FAILURE_MESSAGE);
      expect(result.stderr).toContain('pre-commit bootstrap/install failed');
    },
  );

  it('installs pre-commit before running it when only pre-commit is selected', () => {
    const steps = resolveCiSteps({ steps: ['pre-commit'] });
    expect(steps).toEqual(['install:pre-commit', 'pre-commit']);

    const script = commandScript(
      buildCiDockerArgs({
        repoRoot: REPO_ROOT,
        steps,
        uid: UID,
        gid: GID,
      }),
    );

    const installAt = script.indexOf(PRE_COMMIT_INSTALL_COMMAND);
    expect(installAt).toBeGreaterThan(-1);
    expect(script.indexOf(PRE_COMMIT_RUN_COMMAND)).toBeGreaterThan(installAt);
    expect(script).not.toContain('npm ci');
    expect(script).not.toContain('npm run typecheck');
  });

  it('writes the Vitest report once and reuses it from verify:doc-counts', () => {
    const script = commandScript(
      buildCiDockerArgs({
        repoRoot: REPO_ROOT,
        steps: resolveCiSteps(),
        uid: UID,
        gid: GID,
        lockHash: LOCK_HASH,
      }),
    );

    const unitLines = script
      .split('\n')
      .filter((line) => line.includes('npm run test:unit'));
    expect(unitLines).toEqual([UNIT_TEST_COMMAND]);
    expect(UNIT_TEST_COMMAND).toContain(`--outputFile=${VITEST_REPORT}`);
    expect(UNIT_TEST_COMMAND).toContain('--reporter=json');
    expect(UNIT_TEST_COMMAND).toContain('--reporter=default');

    // The doc-counts gate reuses that report and must not run the unit tests
    // again: its only unit-test command is the one above.
    expect(DOC_COUNTS_COMMAND).toContain(`--report ${VITEST_REPORT}`);
    expect(script).toContain(DOC_COUNTS_COMMAND);
    expect(script.split(UNIT_TEST_COMMAND)).toHaveLength(2);

    // The screenshot gates and score sit exactly where the remote job puts
    // them: the screenshot gates before build, score after the byte baseline.
    const order = [
      UNIT_TEST_COMMAND,
      DOC_COUNTS_COMMAND,
      DOC_DIMS_COMMAND,
      SHA256_COMMAND,
      WEBKIT_COMMAND,
      'npm run build',
      'npm run check:budget',
      BUDGET_DOCS_WRITE_COMMAND,
      'npm run check:budget-docs',
      'npm run check:score-baseline',
      SCORE_COMMAND,
    ];
    let previous = -1;
    for (const command of order) {
      const at = script.indexOf(command);
      expect(at).toBeGreaterThan(previous);
      previous = at;
    }
  });

  it('runs check:pages-build between build and check:pwa for an explicit selection', () => {
    const steps = resolveCiSteps({
      steps: ['check:pwa', 'check:pages-build', 'build'],
    });
    expect(steps).toEqual(['build', 'check:pages-build', 'check:pwa']);

    const script = commandScript(
      buildCiDockerArgs({
        repoRoot: REPO_ROOT,
        steps,
        uid: UID,
        gid: GID,
      }),
    );

    const buildAt = script.indexOf('npm run build');
    const pagesAt = script.indexOf('npm run check:pages-build');
    const pwaAt = script.indexOf('npm run check:pwa');
    expect(buildAt).toBeGreaterThan(-1);
    expect(pagesAt).toBeGreaterThan(buildAt);
    expect(pwaAt).toBeGreaterThan(pagesAt);
  });

  it('keeps the local dist gate order consistent with the verify job', () => {
    const remote = verifyRunCommands();
    const remoteBuild = remote.indexOf('npm run build');
    const remotePages = remote.indexOf(PAGES_BUILD_CHECK_COMMAND);
    const remotePwa = remote.indexOf('npm run check:pwa');
    expect(remoteBuild).toBeGreaterThan(-1);
    expect(remotePages).toBeGreaterThan(-1);
    expect(remotePwa).toBeGreaterThan(-1);
    expect(remoteBuild).toBeLessThan(remotePages);
    expect(remotePages).toBeLessThan(remotePwa);

    // The local step runs the same npm script, and that script runs the same
    // CLI as the verify job's "Pages build check" step.
    expect(packageScripts()['check:pages-build']).toBe(PAGES_BUILD_CHECK_COMMAND);
    expect(CI_STEPS['check:pages-build']).toBe('check:pages-build');

    const local = [...CI_DEFAULT_STEP_NAMES];
    const localBuild = local.indexOf('build');
    const localPages = local.indexOf('check:pages-build');
    const localPwa = local.indexOf('check:pwa');
    expect(localPages).toBe(localBuild + 1);
    expect(localPwa).toBeGreaterThan(localPages);
  });

  it('runs check:pwa after build for an explicit build,check:pwa selection', () => {
    const steps = resolveCiSteps({ steps: ['build', 'check:pwa'] });
    expect(steps).toEqual(['build', 'check:pwa']);

    const script = commandScript(
      buildCiDockerArgs({
        repoRoot: REPO_ROOT,
        steps,
        uid: UID,
        gid: GID,
      }),
    );

    const buildAt = script.indexOf('npm run build');
    const pwaAt = script.indexOf('npm run check:pwa');
    expect(buildAt).toBeGreaterThan(-1);
    expect(pwaAt).toBeGreaterThan(buildAt);
    expect(script.slice(buildAt, pwaAt)).not.toContain('npm run check:');
  });

  it('appends the flake gate after the e2e run and only with --e2e', () => {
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

    expect(defaultScript).not.toContain(E2E_STEP_COMMAND);
    expect(defaultScript).not.toContain(E2E_FLAKES_COMMAND);
    expect(e2eScript).toContain(E2E_STEP_COMMAND);
    expect(e2eScript.indexOf(E2E_STEP_COMMAND)).toBeGreaterThan(
      e2eScript.indexOf('npm run build'),
    );
    // The flake gate reads the JSON report the CI e2e run writes, so it runs
    // after the e2e step as the last command of the local sequence.
    expect(e2eScript).toContain(E2E_FLAKES_COMMAND);
    expect(e2eScript.indexOf(E2E_FLAKES_COMMAND)).toBeGreaterThan(
      e2eScript.indexOf(E2E_STEP_COMMAND),
    );
    expect(e2eScript.endsWith(`\n${E2E_FLAKES_COMMAND}`)).toBe(true);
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

  it('reads package-lock.json from the requested repoRoot', () => {
    const seen: string[] = [];

    packageLockHash({
      repoRoot: '/tmp/other-worktree',
      readFile: (path) => {
        seen.push(path);
        return Buffer.from('lockfile');
      },
    });

    expect(seen).toEqual([resolve('/tmp/other-worktree', 'package-lock.json')]);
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

  it('fails the container run when check:pages-build fails', async () => {
    const spawn = createSpawnStub(5);
    const sync = createSpawnSyncStub();

    await expect(
      runCiWith({
        argv: ['--steps', 'build,check:pages-build,check:pwa'],
        spawn: spawn.spawn,
        spawnSync: sync.spawnSync,
      }),
    ).resolves.toBe(5);

    const args = spawn.calls[0]?.args ?? [];
    expect(commandScript(args)).toContain('npm run check:pages-build');
  });

  it('propagates a non-zero container exit code from every added gate', async () => {
    const gates = [
      ['install:pre-commit', 10, PRE_COMMIT_INSTALL_COMMAND],
      ['pre-commit', 11, PRE_COMMIT_RUN_COMMAND],
      ['test:unit', 3, UNIT_TEST_COMMAND],
      ['verify:doc-counts', 4, DOC_COUNTS_COMMAND],
      ['verify:screenshots:doc-dims', 5, DOC_DIMS_COMMAND],
      ['verify:screenshots:sha256', 6, SHA256_COMMAND],
      ['verify:screenshots:webkit', 12, WEBKIT_COMMAND],
      ['check:score-baseline', 7, 'npm run check:score-baseline'],
      ['score', 8, SCORE_COMMAND],
      ['check:e2e-flakes', 9, E2E_FLAKES_COMMAND],
    ] as const;

    for (const [step, exitCode, expectedCommand] of gates) {
      const spawn = createSpawnStub(exitCode);
      const sync = createSpawnSyncStub();

      await expect(
        runCiWith({
          argv: ['--steps', step],
          spawn: spawn.spawn,
          spawnSync: sync.spawnSync,
        }),
      ).resolves.toBe(exitCode);

      const script = commandScript(spawn.calls[0]?.args ?? []);
      expect(
        script,
        `${step} should be the exact command whose failure sets the exit code`,
      ).toContain(expectedCommand);
    }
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
    const linkedCommonDir = '/home/tester/repo/.git';

    const code = await runCiContainer({
      argv: ['--dry-run'],
      repoRoot: REPO_ROOT,
      spawn: forbiddenSpawn(),
      spawnSync: gitProbeSpawnSync(linkedCommonDir),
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
    expect(command).toContain(`-v ${linkedCommonDir}:${linkedCommonDir}:ro`);
    expect(command).toContain(PINNED_IMAGE);
    expect(command).toContain('npm run check:pages-build');
    // The dry run lists every local gate: pre-commit and its installer, the
    // report reuse, the screenshot verifications and score, with e2e left
    // for --e2e.
    // The dry-run command shell-quotes the whole script, so assert the
    // offline install fragments rather than the unquoted inner command.
    expect(command).toContain(
      '/usr/bin/python3 /work/scripts/precommit/get-pip.py --user --break-system-packages',
    );
    expect(command).toContain(
      '--no-index --find-links /work/scripts/precommit/wheelhouse pre-commit==4.7.0',
    );
    expect(command).toContain(PRE_COMMIT_RUN_COMMAND);
    expect(command).not.toContain('bootstrap.pypa.io');
    expect(command).not.toMatch(/\bcurl\b/);
    expect(
      command.indexOf('/usr/bin/python3 /work/scripts/precommit/get-pip.py'),
    ).toBeLessThan(command.indexOf(PRE_COMMIT_RUN_COMMAND));
    expect(command.indexOf(PRE_COMMIT_RUN_COMMAND)).toBeLessThan(
      command.indexOf('npm run typecheck'),
    );
    expect(command).toContain(UNIT_TEST_COMMAND);
    expect(command).toContain(DOC_COUNTS_COMMAND);
    expect(command).toContain(DOC_DIMS_COMMAND);
    expect(command).toContain(SHA256_COMMAND);
    expect(command).toContain(WEBKIT_COMMAND);
    expect(command.indexOf(SHA256_COMMAND)).toBeLessThan(command.indexOf(WEBKIT_COMMAND));
    expect(command.indexOf(WEBKIT_COMMAND)).toBeLessThan(command.indexOf('npm run build'));
    expect(command).toContain(SCORE_COMMAND);
    expect(command).not.toContain(E2E_FLAKES_COMMAND);
  });

  it('prints the WebKit artifact gate for --dry-run --steps verify:screenshots:webkit', async () => {
    const printed: string[] = [];

    const code = await runCiContainer({
      argv: ['--dry-run', '--steps', 'verify:screenshots:webkit'],
      repoRoot: REPO_ROOT,
      spawn: forbiddenSpawn(),
      spawnSync: gitProbeSpawnSync(),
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
    expect(command).toContain(WEBKIT_COMMAND);
    expect(command).not.toContain('npm run build');
  });

  it('prints the e2e flake gate after the e2e run on --e2e --dry-run', async () => {
    const printed: string[] = [];

    const code = await runCiContainer({
      argv: ['--dry-run', '--e2e'],
      repoRoot: REPO_ROOT,
      spawn: forbiddenSpawn(),
      spawnSync: gitProbeSpawnSync(),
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
    expect(command).toContain(E2E_STEP_COMMAND);
    expect(command).toContain(E2E_FLAKES_COMMAND);
    expect(command.indexOf(E2E_STEP_COMMAND)).toBeLessThan(
      command.indexOf(E2E_FLAKES_COMMAND),
    );
  });

  it('fails before touching Docker when the default offline source is tampered', async () => {
    const repoRoot = makeTempDir('run-ci-repo-');
    writePreCommitSource(join(repoRoot, 'scripts', 'precommit'), { tamper: true });
    const spawn = createSpawnStub(0);
    const sync = createSpawnSyncStub();

    await expect(
      runCiContainer({
        argv: ['--steps', 'install:pre-commit'],
        repoRoot,
        env: {},
        spawn: spawn.spawn,
        spawnSync: sync.spawnSync,
        getuid: () => UID,
        getgid: () => GID,
        readFile: () => Buffer.from('lockfile'),
      }),
    ).rejects.toThrow(/get-pip\.py.*sha256 mismatch/);
    expect(spawn.calls).toHaveLength(0);
    expect(sync.calls).toHaveLength(0);
  });

  it('fails before touching Docker when CI_PRE_COMMIT_SOURCE_DIR points at a tampered source', async () => {
    const source = makeTempDir('run-ci-source-');
    writePreCommitSource(source, { tamper: true });
    const spawn = createSpawnStub(0);
    const sync = createSpawnSyncStub();

    await expect(
      runCiWith({
        argv: ['--steps', 'install:pre-commit'],
        env: { [CI_PRE_COMMIT_SOURCE_DIR]: source },
        spawn: spawn.spawn,
        spawnSync: sync.spawnSync,
      }),
    ).rejects.toThrow(/sha256 mismatch/);
    expect(spawn.calls).toHaveLength(0);
    expect(sync.calls).toHaveLength(0);
  });

  it('fails before touching Docker when the default offline source has an unlisted wheel', async () => {
    const repoRoot = makeTempDir('run-ci-repo-');
    const unlistedWheel = 'unlisted-default-1.0-py3-none-any.whl';
    writePreCommitSource(join(repoRoot, 'scripts', 'precommit'), {
      unlistedWheels: [unlistedWheel],
    });
    const spawn = createSpawnStub(0);
    const sync = createSpawnSyncStub();

    const error = await runCiContainer({
      argv: ['--steps', 'install:pre-commit'],
      repoRoot,
      env: {},
      spawn: spawn.spawn,
      spawnSync: sync.spawnSync,
      getuid: () => UID,
      getgid: () => GID,
      readFile: () => Buffer.from('lockfile'),
    }).then(
      () => {
        throw new Error('runCiContainer must reject an unlisted wheel');
      },
      (reason: unknown) => reason,
    );

    expect(error).toBeInstanceOf(Error);
    const message = error instanceof Error ? error.message : String(error);
    expect(message).toContain(`"wheelhouse/${unlistedWheel}"`);
    expect(message).toContain(
      `Set ${CI_PRE_COMMIT_SOURCE_DIR} to a local source directory`,
    );
    expect(spawn.calls).toHaveLength(0);
    expect(sync.calls).toHaveLength(0);
  });

  it('fails before touching Docker when CI_PRE_COMMIT_SOURCE_DIR has an unlisted wheel', async () => {
    const source = makeTempDir('run-ci-source-');
    const unlistedWheel = 'unlisted-local-1.0-py3-none-any.whl';
    writePreCommitSource(source, { unlistedWheels: [unlistedWheel] });
    const spawn = createSpawnStub(0);
    const sync = createSpawnSyncStub();

    const error = await runCiWith({
      argv: ['--steps', 'install:pre-commit'],
      env: { [CI_PRE_COMMIT_SOURCE_DIR]: source },
      spawn: spawn.spawn,
      spawnSync: sync.spawnSync,
    }).then(
      () => {
        throw new Error('runCiContainer must reject an unlisted wheel');
      },
      (reason: unknown) => reason,
    );

    expect(error).toBeInstanceOf(Error);
    const message = error instanceof Error ? error.message : String(error);
    expect(message).toContain(`"wheelhouse/${unlistedWheel}"`);
    expect(message).toContain(
      `Set ${CI_PRE_COMMIT_SOURCE_DIR} to a local source directory`,
    );
    expect(spawn.calls).toHaveLength(0);
    expect(sync.calls).toHaveLength(0);
  });

  it('maps an in-repo CI_PRE_COMMIT_SOURCE_DIR to /work without an extra mount', async () => {
    const repoRoot = makeTempDir('run-ci-repo-');
    writePreCommitSource(join(repoRoot, 'vendor', 'precommit'));
    const printed: string[] = [];

    const code = await runCiContainer({
      argv: ['--dry-run', '--steps', 'install:pre-commit'],
      repoRoot,
      env: { [CI_PRE_COMMIT_SOURCE_DIR]: 'vendor/precommit' },
      spawn: forbiddenSpawn(),
      spawnSync: gitSpawnSyncFor(join(repoRoot, '.git')),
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
    expect(command).toContain(`-v ${repoRoot}:/work`);
    expect(command).not.toContain(`${join(repoRoot, 'vendor', 'precommit')}:`);
    expect(command).toContain('/work/vendor/precommit/get-pip.py');
    expect(command).toContain(
      '--no-index --find-links /work/vendor/precommit/wheelhouse',
    );
    expect(command).not.toContain('bootstrap.pypa.io');
    expect(command).not.toMatch(/\bcurl\b/);
  });

  it('mounts an outside-repo CI_PRE_COMMIT_SOURCE_DIR read-only and uses its host path', async () => {
    const repoRoot = makeTempDir('run-ci-repo-');
    const source = makeTempDir('run-ci-source-');
    writePreCommitSource(source);
    const printed: string[] = [];

    const code = await runCiContainer({
      argv: ['--dry-run', '--steps', 'install:pre-commit'],
      repoRoot,
      env: { [CI_PRE_COMMIT_SOURCE_DIR]: source },
      spawn: forbiddenSpawn(),
      spawnSync: gitSpawnSyncFor(join(repoRoot, '.git')),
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
    const worktreeMountAt = command.indexOf(`-v ${repoRoot}:/work`);
    const sourceMountAt = command.indexOf(`-v ${source}:${source}:ro`);
    expect(worktreeMountAt).toBeGreaterThan(-1);
    expect(sourceMountAt).toBeGreaterThan(worktreeMountAt);
    expect(command).toContain(`${source}/get-pip.py`);
    expect(command).toContain(`--no-index --find-links ${source}/wheelhouse`);
    expect(command).not.toContain('bootstrap.pypa.io');
    expect(command).not.toMatch(/\bcurl\b/);
  });

  it('mounts a linked worktree git common dir read-only in the run argv', async () => {
    const spawn = createSpawnStub(0);
    const sync = createSpawnSyncStub({ gitCommonDir: '/home/tester/repo/.git' });

    await expect(
      runCiWith({
        argv: ['--steps', 'test:unit'],
        spawn: spawn.spawn,
        spawnSync: sync.spawnSync,
      }),
    ).resolves.toBe(0);

    const args = spawn.calls[0]?.args ?? [];
    const mountAt = args.indexOf('/home/tester/repo/.git:/home/tester/repo/.git:ro');
    expect(mountAt).toBeGreaterThan(args.indexOf(`${REPO_ROOT}:/work`));
    expect(mountAt).toBeLessThan(args.indexOf('-w'));
  });

  it('keeps the old argv and warns when git cannot be resolved', async () => {
    const spawn = createSpawnStub(0);
    const sync = createSpawnSyncStub({
      gitStatus: 128,
      gitStderr: 'fatal: not a git repository (or any parent up to mount point /work)',
    });
    const warnings: string[] = [];

    await expect(
      runCiWith({
        argv: ['--steps', 'typecheck'],
        spawn: spawn.spawn,
        spawnSync: sync.spawnSync,
        logger: {
          log: () => {},
          warn: (...args: unknown[]) => {
            warnings.push(args.map(String).join(' '));
          },
        },
      }),
    ).resolves.toBe(0);

    const args = spawn.calls[0]?.args ?? [];
    expect(args.filter((arg) => arg.endsWith(':ro'))).toEqual([]);
    expect(args[args.indexOf('-v') + 1]).toBe(`${REPO_ROOT}:/work`);
    expect(args[args.indexOf('--user') + 1]).toBe(`${UID}:${GID}`);
    expect(warnings.join('\n')).toMatch(/cannot resolve the git common dir/);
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
    expect(result.stderr).toMatch(/^run-ci-container: Unknown CI step "deploy"/);
    expect(result.stdout).toBe('');
  });

  it.skipIf(process.platform === 'win32')(
    'propagates a non-zero container exit code to the process exit code',
    () => {
      const fake = createFakeDocker(9);
      try {
        const path =
          process.env.PATH === undefined
            ? fake.binDir
            : `${fake.binDir}${delimiter}${process.env.PATH}`;
        const result = runCli(['--steps', 'typecheck'], {
          env: {
            ...process.env,
            PATH: path,
            FAKE_DOCKER_LOG: fake.logPath,
          },
          preload: fake.preloadPath,
        });

        expect(result.error).toBeUndefined();
        expect(result.status).toBe(9);
        expect(readFileSync(fake.logPath, 'utf8').trim().split('\n')).toEqual([
          'info',
          'image',
          `run user=${PRELOAD_UID}:${PRELOAD_GID}`,
        ]);
      } finally {
        fake.cleanup();
      }
    },
  );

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

  it('prints verify:screenshots:webkit on --dry-run --steps verify:screenshots:webkit and exits 0', () => {
    const fake = createFakeDocker(0);
    try {
      const result = runCli(
        ['--dry-run', '--steps', 'verify:screenshots:webkit'],
        { preload: fake.preloadPath },
      );

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('docker run');
      expect(result.stdout).toContain(WEBKIT_COMMAND);
      expect(result.stdout).not.toContain('npm run build');
    } finally {
      fake.cleanup();
    }
  });
});
