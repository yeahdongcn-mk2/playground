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
 * requested steps in this fixed order. A linked worktree's git common dir sits
 * outside `/work`, so it is resolved on the host and bind-mounted read-only at
 * the same absolute path; otherwise the worktree's `.git` file points at a path
 * that does not exist inside the container and git commands cannot run.
 *
 *   npm ci (only when node_modules is missing or the lock marker differs)
 *   -> install pre-commit 4.7.0 into the caller-writable HOME
 *   -> pre-commit run --all-files --show-diff-on-failure
 *   -> npm run typecheck
 *   -> npm run lint
 *   -> npm run test:unit (also writes test-results/vitest-report.json)
 *   -> npm run verify:doc-counts -- --report test-results/vitest-report.json
 *   -> npm run verify:screenshots:doc-dims
 *   -> npm run verify:screenshots:sha256
 *   -> npm run verify:screenshots:webkit
 *   -> npm run build
 *   -> npm run check:pages-build
 *   -> npm run check:pwa
 *   -> npm run check:budget
 *   -> npm run budget:docs:write
 *   -> npm run check:budget-docs
 *   -> npm run check:score-baseline
 *   -> npm run score
 *
 * The order follows the remote `verify` job in `.github/workflows/ci.yml`,
 * with one addition: the local entry runs `verify:screenshots:webkit`
 * explicitly before `build`, in addition to the indirect run inside `score`
 * after `build` that both entries perform.
 * The only remote-only gate left is the WebKit narrow smoke test: it needs the
 * WebKit capture flow and is deliberately not part of this entry.
 *
 * The image's `/usr/bin/python3` has no pip, and the container runs as the
 * calling host uid / gid rather than root, so it cannot write the system
 * Python. The install step therefore bootstraps pip from the repository's
 * verified offline source (`scripts/precommit/`) into the caller-writable HOME
 * (`/tmp/.local`) and installs the same pinned `pre-commit==4.7.0` as the
 * remote job from that source's local `wheelhouse/` with `--no-index
 * --find-links`; the run step invokes that binary. It never downloads
 * `get-pip.py` from bootstrap.pypa.io or installs from PyPI.
 *
 * Before Docker starts, the entry resolves the offline source
 * (`scripts/precommit/` by default, or `CI_PRE_COMMIT_SOURCE_DIR` when set)
 * and verifies every file listed in its `manifest.json` against the recorded
 * sha256. An in-repo source maps to `/work/...`; an outside-repo host
 * directory is bind-mounted read-only at its host absolute path. A missing or
 * tampered source fails before Docker is touched, with an error that names the
 * source override. A failure anywhere in the install chain prints a stderr
 * line that names the pre-commit bootstrap/install stage and re-exits with the
 * failing command's non-zero status, so the host receives a non-zero exit code
 * and can tell which stage failed.
 *
 * The container is ephemeral, so the hook environment is created on every run
 * instead of reusing the remote `actions/cache`, and `pre-commit` itself still
 * needs network access to clone the configured hook repository.
 *
 * `test:unit` writes the Vitest JSON report under the gitignored
 * `test-results/`, and the `verify:doc-counts` step reuses that report with
 * `--report` instead of running the unit tests again there (the later `score`
 * step keeps its own measurement, matching the remote job). The screenshot
 * dimensions / sha256 / WebKit artifact gates read committed evidence, and
 * `score` reads that evidence plus the fresh `dist/` the build writes. Unlike
 * the remote job, the local entry verifies the committed doc counts instead of
 * first running `docs:counts:write`: after changing the unit-test count, sync
 * the working tree with `npm run docs:counts:write` and do not commit the
 * generated counts (the remote CI regenerates them). It does run
 * `budget:docs:write` after the build (Issue #2307), matching the remote
 * `Generate budget docs` preparation step: only the working-tree budget lines
 * are refreshed, and nothing is committed.
 * `--e2e` appends `npm run test:e2e` and then
 * `node scripts/check-e2e-flakes.mjs`, which reads the
 * `test-results/e2e-report.json` Playwright writes because the container sets
 * `CI=true`.
 *
 * `--steps` runs only the listed steps, but an explicit `verify:doc-counts`
 * also adds the `test:unit` step that produces its report, so no generated
 * script can reference a report that was never written. An explicit
 * `check:budget-docs` or `check:score-baseline` adds its `budget:docs:write`
 * producer so the gates never measure documents the step did not generate. An
 * explicit `pre-commit` adds its `install:pre-commit` step, so the run step
 * never uses a binary the container did not install. `check:e2e-flakes` is not
 * widened into a full e2e run; selected alone it reads the report of an
 * existing run, and its CLI fails readably when that report is missing.
 * `--dry-run` prints the `docker run` argv without touching Docker. Docker
 * being unavailable, a locally cached image built for another platform, or an
 * unknown step name is reported as a readable error with a non-zero exit code.
 *
 * The module exports its resolution and spawn seams so
 * `tests/unit/run-ci-container.test.ts` can assert the argv and exit-code
 * propagation without starting a container.
 */

import { spawn as defaultSpawn, spawnSync as defaultSpawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync as defaultReadFile } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CAPTURE_PLATFORM,
  CAPTURE_REPO_ROOT,
} from './lib/capture-env.mjs';
import {
  CONTAINER_FIXED_ENV,
  CONTAINER_WORKDIR,
  assertCallerIdentity,
  buildContainerArgs,
  pinnedImageReference,
} from './lib/container-run.mjs';
import {
  PRE_COMMIT_ASSET_DIR,
  buildPreCommitInstallCommand,
  resolvePreCommitSource,
  verifyPreCommitSource,
} from './lib/precommit-bootstrap.mjs';
import { CAPTURE_LOCK_HASH_FILE } from './run-container-capture.mjs';

/**
 * npm script every named CI step runs. `install`, `install:pre-commit` and
 * `pre-commit` have no npm script: the installer bootstraps pip and the run
 * step invokes the installed binary, matching the remote "Install pre-commit"
 * and "Run pre-commit checks" steps. `check:e2e-flakes` runs its Node CLI
 * directly (the remote job does the same).
 */
export const CI_STEPS = Object.freeze({
  install: null,
  'install:pre-commit': null,
  'pre-commit': null,
  typecheck: 'typecheck',
  lint: 'lint',
  'test:unit': 'test:unit',
  'verify:doc-counts': 'verify:doc-counts',
  'verify:screenshots:doc-dims': 'verify:screenshots:doc-dims',
  'verify:screenshots:sha256': 'verify:screenshots:sha256',
  'verify:screenshots:webkit': 'verify:screenshots:webkit',
  build: 'build',
  'check:pages-build': 'check:pages-build',
  'check:pwa': 'check:pwa',
  'check:budget': 'check:budget',
  'budget:docs:write': 'budget:docs:write',
  'check:budget-docs': 'check:budget-docs',
  'check:score-baseline': 'check:score-baseline',
  score: 'score',
  'test:e2e': 'test:e2e',
  'check:e2e-flakes': null,
});

/** Canonical step names in execution order. */
export const CI_STEP_NAMES = Object.freeze(Object.keys(CI_STEPS));

/**
 * Default requested steps in canonical order, before prerequisite preparation
 * steps are expanded and before the optional e2e steps. `resolveCiSteps()` is
 * the full sequence a run executes.
 */
export const CI_DEFAULT_STEP_NAMES = Object.freeze([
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
  'check:budget-docs',
  'check:score-baseline',
  'score',
]);

/** The step `--e2e` appends to the default sequence. */
export const CI_E2E_STEP = 'test:e2e';

/** The flake gate `--e2e` appends after the e2e run. */
const CI_E2E_FLAKES_STEP = 'check:e2e-flakes';

/**
 * The container fixes `HOME` to `/tmp`, so the user site and scripts pip
 * installs as the caller live under that writable directory.
 */
const PRE_COMMIT_USER_PREFIX = `${CONTAINER_FIXED_ENV.HOME}/.local`;
const PRE_COMMIT_BIN = `${PRE_COMMIT_USER_PREFIX}/bin/pre-commit`;

/** Default container path of the vendored offline pre-commit source. */
const DEFAULT_PRE_COMMIT_SOURCE_DIR = `${CONTAINER_WORKDIR}/${PRE_COMMIT_ASSET_DIR}`;

/** The same all-files run the remote "Run pre-commit checks" step uses. */
const PRE_COMMIT_RUN_COMMAND = `${PRE_COMMIT_BIN} run --all-files --show-diff-on-failure`;

/**
 * Steps whose command needs an earlier producer. Both the default run and an
 * explicit `--steps` selection add it, so the budget gates never read
 * documents that were not generated from this build, and a consumer never
 * points at a report that was never written or a pre-commit binary that was
 * never installed.
 */
const CI_STEP_PREREQUISITES = Object.freeze({
  'verify:doc-counts': Object.freeze(['test:unit']),
  'check:budget-docs': Object.freeze(['budget:docs:write']),
  'check:score-baseline': Object.freeze(['budget:docs:write']),
  'pre-commit': Object.freeze(['install:pre-commit']),
});

/** Vitest JSON report under the gitignored container `test-results/` dir. */
function vitestReportPath(workdir) {
  return `${workdir}/test-results/vitest-report.json`;
}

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
 * Expand step names with the producer each consumer needs.
 *
 * `--steps verify:doc-counts` alone would otherwise run a gate whose report was
 * never written; adding `test:unit` keeps the generated script self-contained.
 * `budget:docs:write` is a prerequisite of the two budget gates, so the default
 * run also generates the working-tree budget documents after the build and
 * before either gate. The result is a set because the canonical order is
 * applied afterwards.
 */
function withStepPrerequisites(steps, required = new Set()) {
  for (const step of steps) {
    if (required.has(step)) {
      continue;
    }
    required.add(step);
    withStepPrerequisites(CI_STEP_PREREQUISITES[step] ?? [], required);
  }
  return required;
}

/**
 * Resolve the step sequence.
 *
 * The canonical order always wins so `--steps build,lint` still lints before
 * building. Every selection adds the producer of any report or working-tree
 * artifact it reads. `--e2e` appends the e2e step and its flake gate,
 * including when `--steps` is given.
 */
export function resolveCiSteps({ e2e = false, steps = null } = {}) {
  const e2eSteps = e2e ? [CI_E2E_STEP, CI_E2E_FLAKES_STEP] : [];
  const requested = [
    ...withStepPrerequisites(
      steps === null ? CI_DEFAULT_STEP_NAMES : steps.map(canonicalStepName),
    ),
    ...e2eSteps,
  ];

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
 * The exact shell command one canonical step runs inside the container.
 *
 * Most steps are a plain npm script. `test:unit` also writes the Vitest JSON
 * report the doc-counts gate reuses, `verify:doc-counts` points at that report
 * instead of measuring the unit tests again, the two pre-commit steps bootstrap
 * and invoke the pinned binary, and `check:e2e-flakes` runs the Node CLI the
 * remote job runs because it has no npm script.
 */
function ciStepCommand(name, workdir, preCommitSourceDir) {
  if (name === 'install:pre-commit') {
    return buildPreCommitInstallCommand({ sourceDir: preCommitSourceDir });
  }
  if (name === 'pre-commit') {
    return PRE_COMMIT_RUN_COMMAND;
  }
  if (name === 'test:unit') {
    return (
      `npm run test:unit -- --reporter=default --reporter=json ` +
      `--outputFile=${vitestReportPath(workdir)}`
    );
  }
  if (name === 'verify:doc-counts') {
    return `npm run verify:doc-counts -- --report ${vitestReportPath(workdir)}`;
  }
  if (name === 'check:e2e-flakes') {
    return 'node scripts/check-e2e-flakes.mjs';
  }
  const script = CI_STEPS[name];
  if (typeof script !== 'string') {
    throw new Error(`CI step "${name}" has no npm script.`);
  }
  return `npm run ${script}`;
}

/**
 * The one shell script a single `docker run` executes.
 *
 * `npm ci` is conditional on `/work/node_modules` being present and the lock
 * marker matching the current package-lock.json hash. The marker name is shared
 * with the capture entry, so dependencies installed by one container step are
 * reused by the other. Every command runs through `set -euo pipefail` so the
 * first failure is the container exit code. `preCommitSourceDir` is the
 * container path of the verified offline source the install step uses.
 */
export function ciInnerScript(
  steps,
  {
    lockHash = null,
    workdir = CONTAINER_WORKDIR,
    preCommitSourceDir = `${workdir}/${PRE_COMMIT_ASSET_DIR}`,
  } = {},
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
    lines.push(ciStepCommand(name, workdir, preCommitSourceDir));
  }

  return lines.join('\n');
}

/** The last readable detail of a failed `git rev-parse`, stderr first. */
function gitFailureDetail(result) {
  const stderr = String(result?.stderr ?? '').trim();
  if (stderr !== '') {
    return stderr;
  }
  const stdout = String(result?.stdout ?? '').trim();
  if (stdout !== '') {
    return stdout;
  }
  return `git rev-parse exited with ${String(result?.status ?? 'no status')}`;
}

/** Derive the common dir from a worktree git dir, following `commondir`. */
function commonDirFromGitDir(gitDir, readFile) {
  const commondirPath = join(gitDir, 'commondir');
  try {
    const recorded = String(readFile(commondirPath)).trim();
    return {
      commonDir: recorded === '' ? gitDir : resolve(gitDir, recorded),
      error: null,
    };
  } catch (error) {
    if (error?.code === 'ENOENT') {
      // A normal checkout has no `commondir` file; the git dir is the common dir.
      return { commonDir: gitDir, error: null };
    }
    return {
      commonDir: null,
      error: `Cannot read ${commondirPath}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Resolve the host git common dir for `repoRoot` without touching Docker.
 *
 * `--path-format=absolute` needs git 2.31+, so an older git falls back to the
 * plain `--git-common-dir` output resolved against `repoRoot`, and finally to
 * `--absolute-git-dir` plus the worktree's `commondir` file. Returns
 * `{ commonDir: null, error }` when no attempt succeeds; callers decide whether
 * that is fatal.
 */
export function resolveGitCommonDir({
  repoRoot,
  spawnSync = defaultSpawnSync,
  readFile = defaultReadFile,
} = {}) {
  if (typeof repoRoot !== 'string' || repoRoot.trim() === '') {
    throw new TypeError('resolveGitCommonDir needs a non-empty repoRoot path.');
  }

  for (const arguments_ of [
    ['--path-format=absolute', '--git-common-dir'],
    ['--git-common-dir'],
  ]) {
    const result = spawnSync('git', ['-C', repoRoot, 'rev-parse', ...arguments_], {
      encoding: 'utf8',
    });
    if (result?.error !== undefined || result?.status !== 0) {
      continue;
    }
    const value = String(result.stdout ?? '').trim();
    if (value !== '') {
      return { commonDir: resolve(repoRoot, value), error: null };
    }
  }

  const gitDirResult = spawnSync(
    'git',
    ['-C', repoRoot, 'rev-parse', '--absolute-git-dir'],
    { encoding: 'utf8' },
  );
  if (gitDirResult?.error !== undefined) {
    return { commonDir: null, error: gitDirResult.error.message };
  }
  if (gitDirResult.status !== 0) {
    return { commonDir: null, error: gitFailureDetail(gitDirResult) };
  }
  const gitDir = String(gitDirResult.stdout ?? '').trim();
  if (gitDir === '') {
    return {
      commonDir: null,
      error: 'git rev-parse returned an empty git dir',
    };
  }
  return commonDirFromGitDir(gitDir, readFile);
}

/** Whether `candidate` is `parent` itself or a path below it. */
function isPathInside(parent, candidate) {
  const relativePath = relative(resolve(parent), resolve(candidate));
  return (
    relativePath === '' ||
    (relativePath !== '..' &&
      !relativePath.startsWith(`..${sep}`) &&
      !isAbsolute(relativePath))
  );
}

/**
 * Extra read-only mounts that make git metadata usable inside the container.
 *
 * A linked worktree's `.git` is a file pointing at the shared common dir
 * outside `/work`; mounting that common dir at its host absolute path keeps the
 * pointer resolvable, so `git cat-file` / `git archive` can reach the pinned
 * evidence commits. A normal clone's common dir lives inside `repoRoot`, so it
 * needs no extra mount and its docker argv stays exactly the old contract.
 *
 * The mount is read-only by design: the container only needs to read git
 * metadata, and a git command that writes (`git status` index refresh,
 * `git add`, `git commit`) cannot work against it.
 *
 * A host where git cannot be resolved is not fatal: the run keeps working
 * exactly as before, but a warning names the detail so the resulting skip of
 * history-dependent tests is visible in the log instead of silent.
 */
export function resolveGitMounts({
  repoRoot,
  spawnSync = defaultSpawnSync,
  readFile = defaultReadFile,
  logger = console,
} = {}) {
  const { commonDir, error } = resolveGitCommonDir({
    repoRoot,
    spawnSync,
    readFile,
  });
  if (commonDir === null) {
    logger.warn?.(
      `run-ci-container: cannot resolve the git common dir for ${repoRoot}: ` +
        `${error ?? 'unknown git error'}. Git history will be unavailable ` +
        'inside the container; history-dependent tests may skip.',
    );
    return [];
  }
  if (isPathInside(repoRoot, commonDir)) {
    return [];
  }
  return [{ source: commonDir, target: commonDir }];
}

/**
 * Build the `docker run` argv for the requested steps.
 *
 * `buildContainerArgs` owns the fixed flags (pinned image, `--ipc host`,
 * `--platform linux/amd64`, `--user <uid>:<gid>`, `<repoRoot>:/work`, `HOME` and
 * `CI`). `mounts` are passed through after the worktree mount so a linked
 * worktree can bind-mount its git common dir read-only and an outside-repo
 * offline pre-commit source can be mounted read-only at its host absolute
 * path. `preCommitSourceDir` is the container path of that verified source.
 * `assertCallerIdentity` re-checks the generated argv and refuses uid 0.
 */
export function buildCiDockerArgs({
  repoRoot,
  steps,
  uid,
  gid,
  lockHash = null,
  mounts = [],
  preCommitSourceDir = DEFAULT_PRE_COMMIT_SOURCE_DIR,
}) {
  const script = ciInnerScript(steps, { lockHash, preCommitSourceDir });
  const args = buildContainerArgs({
    repoRoot,
    command: ['bash', '-e', '-u', '-o', 'pipefail', '-c', script],
    uid,
    gid,
    mounts,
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
 * Resolves with the container exit code (0 on success). Argument, identity,
 * offline pre-commit source and lockfile errors reject before Docker is
 * touched. The source is resolved (default `scripts/precommit/` or
 * `CI_PRE_COMMIT_SOURCE_DIR`) and verified against its `manifest.json` on the
 * host; an outside-repo source adds a read-only bind mount and its host path
 * is also the container path. Git metadata is resolved on the host before
 * building the argv; when that fails it warns and runs without the extra
 * mount. A dry run returns 0 after printing the argv and never probes Docker
 * or spawns the container.
 */
export async function runCiContainer({
  argv = process.argv.slice(2),
  repoRoot = CAPTURE_REPO_ROOT,
  env = process.env,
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

  const preCommitSource = resolvePreCommitSource({ repoRoot, env });
  verifyPreCommitSource({ sourceDir: preCommitSource.hostPath });

  const lockHash = selected.includes('install')
    ? packageLockHash({ repoRoot, readFile })
    : null;
  const gitMounts = resolveGitMounts({ repoRoot, spawnSync, readFile, logger });
  const mounts = preCommitSource.mount === null
    ? gitMounts
    : [...gitMounts, preCommitSource.mount];
  const args = buildCiDockerArgs({
    repoRoot,
    steps: selected,
    uid,
    gid,
    lockHash,
    mounts,
    preCommitSourceDir: preCommitSource.containerPath,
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
