/**
 * Shared container-run contract for build / test / capture steps (Issue #520).
 *
 * Pipeline worktrees are written to from inside a container. If the container
 * runs as root, every file it creates (`dist/`, `test-results/`,
 * `node_modules/.vite/`) becomes root-owned on the host and the cleanup step
 * can no longer remove it, so the disk only grows. This module is the single
 * source of truth for the docker argv every container step uses:
 *
 * - the image is always the pinned Playwright image from `capture-env.mjs`,
 * - the container always runs as the calling host uid / gid,
 * - the worktree is mounted at `/work` and is the working directory,
 * - callers may add read-only bind mounts (a linked worktree's git common dir),
 * - the fixed `HOME` / `CI` environment never depends on the host shell.
 *
 * It is a pure argument builder: it does not start docker, install anything or
 * mutate the repository. `assertCallerIdentity` refuses uid 0 so only an
 * explicit recycling step can run as root.
 */

import { isAbsolute } from 'node:path';
import {
  CAPTURE_PLATFORM,
  PLAYWRIGHT_IMAGE_PIN,
  PLAYWRIGHT_IMAGE_REPOSITORY,
} from './capture-env.mjs';

/** Mount point and working directory inside every container step. */
export const CONTAINER_WORKDIR = '/work';

/** Environment every container step gets regardless of the host shell. */
export const CONTAINER_FIXED_ENV = Object.freeze({
  HOME: '/tmp',
  CI: 'true',
});

/** The exact image reference every container step must use. */
export function pinnedImageReference() {
  return `${PLAYWRIGHT_IMAGE_REPOSITORY}:${PLAYWRIGHT_IMAGE_PIN.tag}@${PLAYWRIGHT_IMAGE_PIN.digest}`;
}

function assertIdentityValue(name, value) {
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError(
      `${name} must be a non-negative integer, received ${String(value)}.`,
    );
  }
}

function assertRepoRoot(repoRoot) {
  if (typeof repoRoot !== 'string' || repoRoot.trim() === '') {
    throw new TypeError('buildContainerArgs needs a non-empty repoRoot path.');
  }
}

function assertCommand(command) {
  if (!Array.isArray(command) || command.length === 0) {
    throw new TypeError(
      'buildContainerArgs needs a non-empty command argv, such as ["npm", "ci"].',
    );
  }
  for (const argument of command) {
    if (typeof argument !== 'string') {
      throw new TypeError(
        `buildContainerArgs command arguments must be strings, received ${typeof argument}.`,
      );
    }
  }
}

/**
 * Validate the optional extra bind mounts.
 *
 * Every mount is a read-only bind of one absolute host path onto the same
 * absolute path inside the container. The linked-worktree git common dir is the
 * only current caller (Issue #994): the worktree's `.git` file points outside
 * `/work`, so that path must exist inside the container for `git` to resolve.
 */
function assertMounts(mounts) {
  if (!Array.isArray(mounts)) {
    throw new TypeError('buildContainerArgs mounts must be an array.');
  }
  for (const mount of mounts) {
    if (mount === null || typeof mount !== 'object' || Array.isArray(mount)) {
      throw new TypeError(
        'buildContainerArgs mount entries must be { source, target } objects.',
      );
    }
    for (const name of ['source', 'target']) {
      const value = mount[name];
      if (typeof value !== 'string' || value.trim() === '' || !isAbsolute(value)) {
        throw new TypeError(
          `buildContainerArgs mount ${name} must be an absolute path, received ${String(value)}.`,
        );
      }
    }
  }
}

function assertEnvironment(env) {
  if (env === null || typeof env !== 'object' || Array.isArray(env)) {
    throw new TypeError('buildContainerArgs env must be a plain object.');
  }
  for (const name of Object.keys(CONTAINER_FIXED_ENV)) {
    if (Object.hasOwn(env, name)) {
      throw new Error(
        `buildContainerArgs env cannot override the fixed container variable "${name}".`,
      );
    }
  }
  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== 'string') {
      throw new TypeError(
        `buildContainerArgs env value for "${name}" must be a string, received ${typeof value}.`,
      );
    }
  }
}

/**
 * Build the `docker run` argv for one build / test / capture command.
 *
 * Returns `['run', ...flags, image, ...command]`, ready for
 * `spawn('docker', args)`. The fixed flags are always present in this order:
 * `--rm --init --ipc host --platform linux/amd64 --user <uid>:<gid>
 * -v <repoRoot>:/work [-v <mount>:/<mount>:ro ...] -w /work -e HOME=/tmp
 * -e CI=true`. Extra `mounts` are read-only binds, inserted directly after the
 * worktree mount; with no mounts the argv is byte-for-byte the old contract.
 * Extra `env` entries follow in sorted key order so the argv is deterministic.
 *
 * `uid` 0 is accepted here only because the explicit recycling step passes it;
 * callers that run a normal step must pass `assertCallerIdentity`.
 */
export function buildContainerArgs({
  repoRoot,
  command,
  uid,
  gid,
  mounts = [],
  env = {},
  image = pinnedImageReference(),
} = {}) {
  assertRepoRoot(repoRoot);
  assertCommand(command);
  assertIdentityValue('uid', uid);
  assertIdentityValue('gid', gid);
  assertMounts(mounts);
  assertEnvironment(env);

  const pinned = pinnedImageReference();
  if (image !== pinned) {
    throw new Error(
      `Container image "${String(image)}" is not the pinned capture image. ` +
        `Expected "${pinned}".`,
    );
  }

  const args = [
    'run',
    '--rm',
    '--init',
    '--ipc',
    'host',
    '--platform',
    CAPTURE_PLATFORM,
    '--user',
    `${uid}:${gid}`,
    '-v',
    `${repoRoot}:${CONTAINER_WORKDIR}`,
    ...mounts.flatMap(({ source, target }) => ['-v', `${source}:${target}:ro`]),
    '-w',
    CONTAINER_WORKDIR,
    '-e',
    `HOME=${CONTAINER_FIXED_ENV.HOME}`,
    '-e',
    `CI=${CONTAINER_FIXED_ENV.CI}`,
  ];

  for (const name of Object.keys(env).sort()) {
    args.push('-e', `${name}=${env[name]}`);
  }

  args.push(image, ...command);
  return args;
}

/**
 * Assert that a generated `docker run` argv runs as the calling host identity.
 *
 * uid 0 is never a valid caller: a root-owned build artifact cannot be
 * removed by the host user, which is the defect this contract prevents. Only
 * the explicit recycling step may pass 0 to `buildContainerArgs`, and it must
 * not use this check.
 */
export function assertCallerIdentity(args, { uid, gid } = {}) {
  if (!Array.isArray(args)) {
    throw new TypeError('assertCallerIdentity needs the docker argv array.');
  }
  assertIdentityValue('uid', uid);
  assertIdentityValue('gid', gid);

  if (uid === 0) {
    throw new Error(
      'Refusing to run a container step as root (uid 0): build artifacts would ' +
        'be owned by root and the host cleanup could not remove them.',
    );
  }

  const userIndex = args.indexOf('--user');
  if (userIndex === -1) {
    throw new Error(
      'Container argv has no --user flag; it must run as the calling host identity.',
    );
  }

  const expected = `${uid}:${gid}`;
  const actual = args[userIndex + 1];
  if (actual !== expected) {
    throw new Error(
      `Container argv runs as "${String(actual)}" but the caller is "${expected}".`,
    );
  }

  return true;
}
