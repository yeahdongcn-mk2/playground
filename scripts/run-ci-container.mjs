#!/usr/bin/env node
/**
 * Containerised CI entry for pipeline worktrees (Issue #520).
 *
 * A pipeline worktree is built and tested inside the fixed Playwright container
 * so the host needs only Docker, not Node, npm or the project dependencies.
 * Every step runs as the calling host uid / gid through the shared
 * `scripts/lib/container-run.mjs` contract, so the build output (`dist/`,
 * `test-results/`, `node_modules/.vite/`) stays removable by the host user.
 *
 * Host side:
 *
 *   node scripts/run-ci-container.mjs [--e2e] [--steps <csv>] [--dry-run]
 *
 * The current worktree is mounted at `/work` and one container runs the
 * requested steps in this fixed order:
 *
 *   npm ci (only when node_modules is missing or the lock marker differs)
 *   -> npm run typecheck
 *   -> npm run lint
 *   -> npm run test:unit
 *   -> npm run build
 *   -> npm run check:pwa
 *   -> npm run check:budget
 *   -> npm run check:budget-docs
 *   -> npm run check:score-baseline
 *
 * The extra gates mirror the remote CI order; they all read the fresh `dist/`
 * written by the build. `--e2e` appends `npm run test:e2e`. `--steps` runs
 * only the listed steps, `--dry-run` prints the `docker run` argv without
 * touching Docker. Docker being unavailable, a locally cached image built for
 * another platform, or an unknown step name is reported as a readable error
 * with a non-zero exit code.
 *
 * The module exports its resolution and spawn seams so
 * `tests/unit/run-ci-container.test.ts` can assert the argv and exit-code
 * propagation without starting a container.
 */

import { spawn as defaultSpawn, spawnSync as defaultSpawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync as defaultReadFile } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CAPTURE_PLATFORM,
  CAPTURE_REPO_ROOT,
} from './lib/capture-env.mjs';
import {
  CONTAINER_WORKDIR,
  assertCallerIdentity,
  buildContainerArgs,
  pinnedImageReference,
} from './lib/container-run.mjs';
import { CAPTURE_LOCK_HASH_FILE } from './run-container-capture.mjs';

/** npm script every named CI step runs; `install` has no npm script. */
export const CI_STEPS = Object.freeze({
  install: null,
  typecheck: 'typecheck',
  lint: 'lint',
  'test:unit': 'test:unit',
  build: 'build',
  'check:pwa': 'check:pwa',
  'check:budget': 'check:budget',
  'check:budget-docs': 'check:budget-docs',
  'check:score-baseline': 'check:score-baseline',
  'test:e2e': 'test:e2e',
});

/** Canonical step names in execution order. */
export const CI_STEP_NAMES = Object.freeze(Object.keys(CI_STEPS));

/** Steps a normal run executes, before the optional e2e step. */
export const CI_DEFAULT_STEP_NAMES = Object.freeze([
  'install',
  'typecheck',
  'lint',
  'test:unit',
  'build',
  'check:pwa',
  'check:budget',
  'check:budget-docs',
  'check:score-baseline',
]);

/** The step `--e2e` appends to the default sequence. */
export const CI_E2E_STEP = 'test:e2e';

/**
 * Short spellings accepted by `--steps`. The canonical names are the npm
 * scripts, so a caller can copy the command from the failure output.
 */
export const CI_STEP_ALIASES = Object.freeze({
  e2e: 'test:e2e',
  unit: 'test:unit',
});

export const CI_USAGE =
  'Usage: node scripts/run-ci-container.mjs [--e2e] [--steps <step,step>] [--dry-run]';

/** The fixed platform of the pinned image, printed in platform errors. */
const IMAGE_PLATFORM_FORMAT = '{{.Os}}/{{.Architecture}}';

function canonicalStepName(name) {
  const canonical = CI_STEP_ALIASES[name] ?? name;
  if (!Object.hasOwn(CI_STEPS, canonical)) {
    throw new Error(
      `Unknown CI step "${String(name)}". Valid steps: ${CI_STEP_NAMES.join(', ')}.`,
    );
  }
  return canonical;
}

function parseStepList(value) {
  const steps = value
    .split(',')
    .map((step) => step.trim())
    .filter((step) => step !== '');
  if (steps.length === 0) {
    throw new Error(`--steps needs at least one step name. ${CI_USAGE}`);
  }
  return steps;
}

/** Parse `--e2e`, `--steps <csv>` / `--steps=<csv>` and `--dry-run`. */
export function parseCiArgs(argv = process.argv.slice(2)) {
  let e2e = false;
  let dryRun = false;
  let steps = null;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--e2e') {
      e2e = true;
    } else if (argument === '--dry-run') {
      dryRun = true;
    } else if (argument === '--steps') {
      const value = argv[index + 1];
      if (value === undefined) {
        throw new Error(`--steps needs a comma-separated step list. ${CI_USAGE}`);
      }
      steps = parseStepList(value);
      index += 1;
    } else if (argument.startsWith('--steps=')) {
      steps = parseStepList(argument.slice('--steps='.length));
    } else {
      throw new Error(`Unknown option "${String(argument)}". ${CI_USAGE}`);
    }
  }

  return { e2e, dryRun, steps };
}

/**
 * Resolve the step sequence.
 *
 * The canonical order always wins so `--steps build,lint` still lints before
 * building. `--e2e` appends the e2e step, including when `--steps` is given.
 */
export function resolveCiSteps({ e2e = false, steps = null } = {}) {
  const requested =
    steps === null
      ? [...CI_DEFAULT_STEP_NAMES, ...(e2e ? [CI_E2E_STEP] : [])]
      : [...steps.map(canonicalStepName), ...(e2e ? [CI_E2E_STEP] : [])];

  const selected = CI_STEP_NAMES.filter((name) => requested.includes(name));
  if (selected.length === 0) {
    throw new Error(`No CI steps selected. ${CI_USAGE}`);
  }
  return selected;
}

/**
 * The host uid / gid every container step must use.
 *
 * `assertCallerIdentity` refuses uid 0 for generated args, but the identity is
 * checked here too so a root caller fails before Docker is touched.
 */
export function currentCallerIdentity({
  getuid = process.getuid,
  getgid = process.getgid,
} = {}) {
  if (typeof getuid !== 'function' || typeof getgid !== 'function') {
    throw new Error(
      'This container CI entry needs a POSIX caller identity, but ' +
        'process.getuid/process.getgid are unavailable.',
    );
  }

  const uid = getuid();
  const gid = getgid();
  if (uid === 0) {
    throw new Error(
      'Refusing to run container CI steps as root (uid 0): generated files would ' +
        'be owned by root and the host could not clean the worktree.',
    );
  }
  return { uid, gid };
}

/** Stable sha256 of package-lock.json; the npm ci decision marker value. */
export function packageLockHash({
  repoRoot = CAPTURE_REPO_ROOT,
  readFile = defaultReadFile,
} = {}) {
  const lockfilePath = resolve(repoRoot, 'package-lock.json');
  let contents;
  try {
    contents = readFile(lockfilePath);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot read ${lockfilePath} to decide whether npm ci is required: ${detail}`,
    );
  }
  return createHash('sha256').update(contents).digest('hex');
}

/**
 * The one shell script a single `docker run` executes.
 *
 * `npm ci` is conditional on `/work/node_modules` being present and the lock
 * marker matching the current package-lock.json hash. The marker name is shared
 * with the capture entry, so dependencies installed by one container step are
 * reused by the other. Every command runs through `set -euo pipefail` so the
 * first failure is the container exit code.
 */
export function ciInnerScript(
  steps,
  { lockHash = null, workdir = CONTAINER_WORKDIR } = {},
) {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new TypeError('ciInnerScript needs a non-empty step list.');
  }
  const commands = steps.map(canonicalStepName);
  const lines = ['set -euo pipefail'];

  if (commands.includes('install')) {
    if (typeof lockHash !== 'string' || !/^[0-9a-f]{64}$/.test(lockHash)) {
      throw new TypeError(
        'ciInnerScript needs the sha256 package-lock hash when the install step runs.',
      );
    }
    const marker = `${workdir}/${CAPTURE_LOCK_HASH_FILE}`;
    lines.push(
      `if [ ! -d ${workdir}/node_modules ] || ` +
        `[ "$(cat ${marker} 2>/dev/null)" != "${lockHash}" ]; then`,
      '  npm ci --no-audit --no-fund',
      `  printf '%s\\n' "${lockHash}" > ${marker}`,
      'fi',
    );
  }

  for (const name of commands) {
    if (name === 'install') {
      continue;
    }
    lines.push(`npm run ${CI_STEPS[name]}`);
  }

  return lines.join('\n');
}

/**
 * Build the `docker run` argv for the requested steps.
 *
 * `buildContainerArgs` owns the fixed flags (pinned image, `--ipc host`,
 * `--platform linux/amd64`, `--user <uid>:<gid>`, `<repoRoot>:/work`, `HOME` and
 * `CI`). `assertCallerIdentity` re-checks the generated argv and refuses uid 0.
 */
export function buildCiDockerArgs({ repoRoot, steps, uid, gid, lockHash = null }) {
  const script = ciInnerScript(steps, { lockHash });
  const args = buildContainerArgs({
    repoRoot,
    command: ['bash', '-e', '-u', '-o', 'pipefail', '-c', script],
    uid,
    gid,
  });
  assertCallerIdentity(args, { uid, gid });
  return args;
}

/** Quote one argv entry so `--dry-run` prints a copy-pasteable command. */
function quoteShellArgument(value) {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) {
    return value;
  }
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function formatCiCommand(command, args) {
  return [command, ...args].map(quoteShellArgument).join(' ');
}

/** Fail with a readable error when the Docker CLI or daemon is missing. */
export function preflightDocker({ spawnSync = defaultSpawnSync } = {}) {
  const result = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
    encoding: 'utf8',
  });
  if (result?.error) {
    if (result.error.code === 'ENOENT') {
      throw new Error(
        'Docker CLI was not found: install Docker to run the containerised CI steps.',
      );
    }
    throw new Error(`Docker is not available: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = String(result.stderr ?? '').trim() || 'no detail';
    throw new Error(
      `Docker daemon is not reachable (docker info exited with ${result.status}): ${detail}`,
    );
  }
}

/**
 * Fail when a cached pinned image was built for another platform.
 *
 * The pinned digest is a multi-arch manifest, so an arm64 host can resolve the
 * same reference to a different image. `docker run --platform linux/amd64`
 * requests the right variant but does not prove which image a stale local tag
 * holds, so an inspectable image is checked before the run. A missing local
 * image is fine: the run pulls the requested platform.
 */
export function assertPinnedImagePlatform({
  spawnSync = defaultSpawnSync,
  image = pinnedImageReference(),
  platform = CAPTURE_PLATFORM,
} = {}) {
  const inspected = spawnSync(
    'docker',
    ['image', 'inspect', '--format', IMAGE_PLATFORM_FORMAT, image],
    { encoding: 'utf8' },
  );
  if (inspected?.error) {
    throw new Error(
      `Cannot inspect the pinned CI image ${image}: ${inspected.error.message}`,
    );
  }
  if (inspected.status !== 0) {
    return;
  }

  const actual = String(inspected.stdout ?? '').trim();
  if (actual === platform) {
    return;
  }
  throw new Error(
    `Pinned CI image ${image} is platform "${actual === '' ? 'unavailable' : actual}", ` +
      `but container CI steps must run on "${platform}". The digest is a multi-arch ` +
      `manifest: pull the ${platform} variant or run on an amd64 host.`,
  );
}

/** Run the container with inherited stdio and resolve with its exit code. */
export function runDockerContainer({
  args,
  spawn: spawnImpl = defaultSpawn,
}) {
  return new Promise((resolvePromise, reject) => {
    let child;
    try {
      child = spawnImpl('docker', args, { stdio: 'inherit' });
    } catch (error) {
      reject(
        new Error(
          `Cannot start docker: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
      return;
    }

    child.once('error', (error) => {
      reject(new Error(`Cannot start docker: ${error.message}`));
    });
    child.once('exit', (code) => {
      // A child killed by a signal reports a null code; that is never success.
      resolvePromise(typeof code === 'number' ? code : 1);
    });
  });
}

/**
 * Run the requested CI steps in the pinned container.
 *
 * Resolves with the container exit code (0 on success). Argument, identity and
 * lockfile errors reject before Docker is touched; a dry run returns 0 after
 * printing the argv and never calls `spawn` / `spawnSync`.
 */
export async function runCiContainer({
  argv = process.argv.slice(2),
  repoRoot = CAPTURE_REPO_ROOT,
  spawn = defaultSpawn,
  spawnSync = defaultSpawnSync,
  getuid = process.getuid,
  getgid = process.getgid,
  readFile = defaultReadFile,
  logger = console,
} = {}) {
  const { e2e, dryRun, steps } = parseCiArgs(argv);
  const selected = resolveCiSteps({ e2e, steps });
  const { uid, gid } = currentCallerIdentity({ getuid, getgid });

  const lockHash = selected.includes('install')
    ? packageLockHash({ repoRoot, readFile })
    : null;
  const args = buildCiDockerArgs({
    repoRoot,
    steps: selected,
    uid,
    gid,
    lockHash,
  });

  if (dryRun) {
    logger.log(formatCiCommand('docker', args));
    return 0;
  }

  preflightDocker({ spawnSync });
  assertPinnedImagePlatform({ spawnSync });
  return runDockerContainer({ args, spawn });
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  runCiContainer()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(
        `run-ci-container: ${error instanceof Error ? error.message : String(error)}`,
      );
      process.exitCode = 1;
    });
}
