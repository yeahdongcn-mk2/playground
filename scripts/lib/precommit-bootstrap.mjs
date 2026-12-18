/**
 * Offline pre-commit bootstrap contract (Issue #1529).
 *
 * The container entry installs the pinned pre-commit from local assets only.
 * The repository carries that offline source under `scripts/precommit/`:
 *
 *   scripts/precommit/manifest.json
 *   scripts/precommit/get-pip.py
 *   scripts/precommit/wheelhouse/*.whl
 *
 * `manifest.json` is the integrity contract:
 *
 *   {
 *     "preCommitVersion": "4.7.0",
 *     "files": [
 *       { "path": "get-pip.py", "sha256": "<64 lowercase hex>" },
 *       { "path": "wheelhouse/pre_commit-4.7.0-py3-none-any.whl", "sha256": "..." }
 *     ]
 *   }
 *
 * `CI_PRE_COMMIT_SOURCE_DIR` overrides the asset directory on the host. A
 * source inside the repository maps to the same path under `/work`; a host
 * directory outside the repository is bind-mounted read-only at its host
 * absolute path, which is also its container path.
 *
 * The install command uses only local files (`--no-index --find-links`) and
 * never performs a network bootstrap download.
 */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import {
  dirname,
  isAbsolute,
  join,
  posix,
  relative,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTAINER_FIXED_ENV, CONTAINER_WORKDIR } from './container-run.mjs';

const LIB_DIR = dirname(fileURLToPath(import.meta.url));

/** Repository root used when a caller does not pass an explicit one. */
const PRE_COMMIT_REPO_ROOT = resolve(LIB_DIR, '..', '..');

/** The exact pre-commit version installed by local and remote CI. */
export const PRE_COMMIT_VERSION = '4.7.0';

/** Repository-relative default offline asset directory. */
export const PRE_COMMIT_ASSET_DIR = 'scripts/precommit';

/** Host environment variable that overrides the offline source directory. */
export const CI_PRE_COMMIT_SOURCE_DIR = 'CI_PRE_COMMIT_SOURCE_DIR';

/** Manifest file name inside every offline source directory. */
export const PRE_COMMIT_MANIFEST_FILENAME = 'manifest.json';

const GET_PIP_FILENAME = 'get-pip.py';
const WHEELHOUSE_DIRNAME = 'wheelhouse';

/** Actionable hint appended to every source / integrity error. */
const SOURCE_CONFIG_HINT =
  `Set ${CI_PRE_COMMIT_SOURCE_DIR} to a local source directory containing ` +
  `${PRE_COMMIT_MANIFEST_FILENAME}, ${GET_PIP_FILENAME} and ${WHEELHOUSE_DIRNAME}/.`;

/**
 * Stderr line the install command prints when any bootstrap/install stage
 * fails. It names the pinned version and points at the local source override
 * so an offline failure is diagnosable without reading the script source.
 */
export const PRE_COMMIT_INSTALL_FAILURE_MESSAGE =
  'run-ci-container: pre-commit bootstrap/install failed: could not install ' +
  `pre-commit==${PRE_COMMIT_VERSION} from the local offline source; exiting ` +
  `with the failing status (${SOURCE_CONFIG_HINT})`;

/** Raised when the offline source or its manifest violates the contract. */
export class PreCommitBootstrapError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'PreCommitBootstrapError';
  }
}

function describeValue(value) {
  if (value === undefined) return 'undefined';
  if (typeof value === 'symbol') return value.toString();
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function defaultSourceDir() {
  return resolve(PRE_COMMIT_REPO_ROOT, PRE_COMMIT_ASSET_DIR);
}

function assertNonEmptyString(name, value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${name} must be a non-empty string.`);
  }
}

/** Validate one manifest file path; only clean POSIX relative paths pass. */
function validateManifestPath(value, index, label) {
  const field = `${label} files[${index}].path`;
  if (typeof value !== 'string' || value === '') {
    throw new PreCommitBootstrapError(
      `${field} must be a non-empty relative path (received ${describeValue(value)}).`,
    );
  }
  const segments = value.split('/');
  if (
    value !== value.trim() ||
    value.includes('\\') ||
    value.includes('\0') ||
    value.startsWith('/') ||
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..',
    )
  ) {
    throw new PreCommitBootstrapError(
      `${field} must be a clean POSIX relative path without empty, "." or ".." ` +
        `segments (received ${describeValue(value)}).`,
    );
  }
  return value;
}

/**
 * Validate an already-parsed manifest value and return a frozen normalized
 * copy. The pin must equal `expectedVersion` (the repository's
 * {@link PRE_COMMIT_VERSION} by default); every file entry needs a clean
 * relative path and a 64-character lowercase hex sha256, with no duplicates.
 *
 * @param {unknown} value
 * @param {{ expectedVersion?: string, label?: string }} [options]
 */
export function validatePreCommitManifest(
  value,
  { expectedVersion = PRE_COMMIT_VERSION, label = 'pre-commit manifest' } = {},
) {
  if (!isPlainObject(value)) {
    throw new PreCommitBootstrapError(
      `${label} must be a JSON object (received ${describeValue(value)}).`,
    );
  }

  const version = value.preCommitVersion;
  if (typeof version !== 'string' || version.trim() === '') {
    throw new PreCommitBootstrapError(
      `${label} must declare a non-empty string "preCommitVersion".`,
    );
  }
  if (version !== expectedVersion) {
    throw new PreCommitBootstrapError(
      `${label} pins pre-commit ${version}, but this repository requires ` +
        `pre-commit==${expectedVersion}. ${SOURCE_CONFIG_HINT}`,
    );
  }

  const rawFiles = value.files;
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
    throw new PreCommitBootstrapError(
      `${label} must declare a non-empty "files" array with per-file sha256 values.`,
    );
  }

  const seen = new Set();
  const files = rawFiles.map((entry, index) => {
    const field = `${label} files[${index}]`;
    if (!isPlainObject(entry)) {
      throw new PreCommitBootstrapError(
        `${field} must be an object with "path" and "sha256" (received ${describeValue(entry)}).`,
      );
    }
    const filePath = validateManifestPath(entry.path, index, label);
    if (seen.has(filePath)) {
      throw new PreCommitBootstrapError(
        `${label} lists "${filePath}" more than once.`,
      );
    }
    seen.add(filePath);

    const sha256 = entry.sha256;
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
      throw new PreCommitBootstrapError(
        `${label} files[${index}].sha256 for "${filePath}" must be a ` +
          `64-character lowercase hex sha256 (received ${describeValue(sha256)}).`,
      );
    }
    return Object.freeze({ path: filePath, sha256 });
  });

  return Object.freeze({
    preCommitVersion: version,
    files: Object.freeze(files),
  });
}

/**
 * Parse and validate manifest JSON text. `label` prefixes every error so a
 * caller can name the manifest file that failed.
 *
 * @param {string} text
 * @param {{ expectedVersion?: string, label?: string }} [options]
 */
export function parsePreCommitManifest(
  text,
  { expectedVersion = PRE_COMMIT_VERSION, label = 'pre-commit manifest' } = {},
) {
  if (typeof text !== 'string') {
    throw new PreCommitBootstrapError(
      `${label} must be JSON text (received ${describeValue(text)}).`,
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new PreCommitBootstrapError(
      `${label} is not valid JSON: ${errorMessage(error)}`,
    );
  }
  return validatePreCommitManifest(parsed, { expectedVersion, label });
}

/**
 * Read, parse and validate `<sourceDir>/manifest.json` on the host.
 *
 * @param {{
 *   sourceDir?: string,
 *   expectedVersion?: string,
 *   readFile?: (path: string, encoding?: 'utf8') => string | Buffer,
 * }} [options]
 */
export function readPreCommitManifest({
  sourceDir = defaultSourceDir(),
  expectedVersion = PRE_COMMIT_VERSION,
  readFile = readFileSync,
} = {}) {
  assertNonEmptyString('sourceDir', sourceDir);
  const manifestPath = join(sourceDir, PRE_COMMIT_MANIFEST_FILENAME);
  let contents;
  try {
    contents = readFile(manifestPath, 'utf8');
  } catch (error) {
    throw new PreCommitBootstrapError(
      `Cannot read pre-commit manifest ${manifestPath}: ${errorMessage(error)}. ` +
        SOURCE_CONFIG_HINT,
    );
  }
  const text =
    typeof contents === 'string' ? contents : contents.toString('utf8');
  return parsePreCommitManifest(text, {
    expectedVersion,
    label: `Pre-commit manifest ${manifestPath}`,
  });
}

/**
 * Recursively list every file under `sourceDir` as a clean POSIX relative
 * path. Directories are traversed; symlinks and other leaf entries are treated
 * as files so an unexpected entry cannot hide from verification.
 *
 * @param {string} sourceDir
 * @param {string} manifestPath
 * @returns {string[]}
 */
function listSourceFiles(sourceDir, manifestPath) {
  const files = [];
  const walk = (absoluteDir, relativeDir) => {
    let entries;
    try {
      entries = readdirSync(absoluteDir, { withFileTypes: true });
    } catch (error) {
      throw new PreCommitBootstrapError(
        `Cannot read pre-commit source directory ${absoluteDir} while ` +
          `checking ${manifestPath}: ${errorMessage(error)}. ${SOURCE_CONFIG_HINT}`,
      );
    }
    for (const entry of entries) {
      const relativePath =
        relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`;
      const absolutePath = join(absoluteDir, entry.name);
      if (entry.isDirectory()) {
        walk(absolutePath, relativePath);
      } else {
        files.push(relativePath);
      }
    }
  };
  walk(sourceDir, '');
  return files.sort();
}

/**
 * Verify one offline source directory end to end.
 *
 * The manifest must pin {@link PRE_COMMIT_VERSION}, list `get-pip.py` and at
 * least one `wheelhouse/*.whl` file, and every listed file must exist with the
 * exact sha256 recorded in the manifest. The source directory may contain only
 * the manifest itself plus the files it lists; any extra file (including an
 * unlisted wheel or a file in a nested directory) is rejected. Mismatches,
 * missing files and extra files name the relative path and how to point
 * `CI_PRE_COMMIT_SOURCE_DIR` at a verified local source.
 *
 * @param {{
 *   sourceDir?: string,
 *   expectedVersion?: string,
 *   readFile?: (path: string, encoding?: 'utf8') => string | Buffer,
 * }} [options]
 */
export function verifyPreCommitSource({
  sourceDir = defaultSourceDir(),
  expectedVersion = PRE_COMMIT_VERSION,
  readFile = readFileSync,
} = {}) {
  assertNonEmptyString('sourceDir', sourceDir);
  const manifestPath = join(sourceDir, PRE_COMMIT_MANIFEST_FILENAME);
  const manifest = readPreCommitManifest({
    sourceDir,
    expectedVersion,
    readFile,
  });

  const listedPaths = new Set(manifest.files.map((file) => file.path));
  if (!listedPaths.has(GET_PIP_FILENAME)) {
    throw new PreCommitBootstrapError(
      `Pre-commit manifest ${manifestPath} does not list ${GET_PIP_FILENAME}. ` +
        SOURCE_CONFIG_HINT,
    );
  }
  if (
    !manifest.files.some(
      (file) =>
        file.path.startsWith(`${WHEELHOUSE_DIRNAME}/`) &&
        file.path.endsWith('.whl'),
    )
  ) {
    throw new PreCommitBootstrapError(
      `Pre-commit manifest ${manifestPath} does not list any .whl file under ` +
        `${WHEELHOUSE_DIRNAME}/. ${SOURCE_CONFIG_HINT}`,
    );
  }

  const allowedPaths = new Set([
    PRE_COMMIT_MANIFEST_FILENAME,
    ...manifest.files.map((file) => file.path),
  ]);
  const extraPaths = listSourceFiles(sourceDir, manifestPath).filter(
    (filePath) => !allowedPaths.has(filePath),
  );
  if (extraPaths.length > 0) {
    throw new PreCommitBootstrapError(
      `Pre-commit source directory ${sourceDir} contains files not listed in ` +
        `manifest ${manifestPath}: ${extraPaths
          .map((filePath) => `"${filePath}"`)
          .join(', ')}. Remove the extra files or list them in ` +
        `${PRE_COMMIT_MANIFEST_FILENAME}. ${SOURCE_CONFIG_HINT}`,
    );
  }

  const files = manifest.files.map((file) => {
    const hostPath = join(sourceDir, ...file.path.split('/'));
    let contents;
    try {
      contents = readFile(hostPath);
    } catch (error) {
      throw new PreCommitBootstrapError(
        `Cannot read pre-commit source file "${file.path}" from ${sourceDir}: ` +
          `${errorMessage(error)}. ${SOURCE_CONFIG_HINT}`,
      );
    }
    const actual = createHash('sha256').update(contents).digest('hex');
    if (actual !== file.sha256) {
      throw new PreCommitBootstrapError(
        `Pre-commit source file "${file.path}" sha256 mismatch: expected ` +
          `${file.sha256}, got ${actual}. ${SOURCE_CONFIG_HINT}`,
      );
    }
    return Object.freeze({ path: file.path, sha256: file.sha256, hostPath });
  });

  return Object.freeze({
    manifest,
    manifestPath,
    sourceDir,
    files: Object.freeze(files),
  });
}

/**
 * Resolve the host and container view of the offline source directory.
 *
 * With no explicit `sourceDir` and no non-empty `CI_PRE_COMMIT_SOURCE_DIR`,
 * the source is the repository's default `scripts/precommit/`. A relative
 * override is resolved against `repoRoot`. A source under `repoRoot` maps to
 * the matching `/work/...` container path and needs no extra mount; a host
 * directory outside `repoRoot` keeps its absolute path inside the container
 * and returns `mount: { source, target }` for a read-only bind mount.
 *
 * @param {{
 *   repoRoot?: string,
 *   env?: Readonly<Record<string, string | undefined>>,
 *   sourceDir?: string | null,
 * }} [options]
 */
export function resolvePreCommitSource({
  repoRoot = PRE_COMMIT_REPO_ROOT,
  env = process.env,
  sourceDir,
} = {}) {
  assertNonEmptyString('repoRoot', repoRoot);
  const resolvedRepoRoot = resolve(repoRoot);

  let configured = null;
  let fromEnv = false;
  if (sourceDir !== undefined && sourceDir !== null) {
    assertNonEmptyString('sourceDir', sourceDir);
    configured = sourceDir.trim();
  } else if (env !== null && typeof env === 'object') {
    const raw = env[CI_PRE_COMMIT_SOURCE_DIR];
    if (typeof raw === 'string' && raw.trim() !== '') {
      configured = raw.trim();
      fromEnv = true;
    }
  }

  const hostPath =
    configured === null
      ? resolve(resolvedRepoRoot, PRE_COMMIT_ASSET_DIR)
      : resolve(resolvedRepoRoot, configured);
  const relativePathFromRoot = relative(resolvedRepoRoot, hostPath);
  const inRepo =
    relativePathFromRoot === '' ||
    (relativePathFromRoot !== '..' &&
      !relativePathFromRoot.startsWith(`..${sep}`) &&
      !isAbsolute(relativePathFromRoot));

  if (inRepo) {
    const relativePath =
      relativePathFromRoot === ''
        ? ''
        : relativePathFromRoot.split(sep).join('/');
    return Object.freeze({
      hostPath,
      containerPath:
        relativePath === ''
          ? CONTAINER_WORKDIR
          : `${CONTAINER_WORKDIR}/${relativePath}`,
      inRepo: true,
      relativePath,
      mount: null,
      fromEnv,
    });
  }

  const mount = Object.freeze({ source: hostPath, target: hostPath });
  return Object.freeze({
    hostPath,
    containerPath: hostPath,
    inRepo: false,
    relativePath: null,
    mount,
    fromEnv,
  });
}

/** Quote one argv entry so a container shell keeps paths with spaces intact. */
function shellQuote(value) {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) {
    return value;
  }
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * Build the offline `install:pre-commit` shell command for one container run.
 *
 * `sourceDir` is the container path returned by
 * {@link resolvePreCommitSource} (`containerPath`), not the host path. The
 * command bootstraps pip from the verified local `get-pip.py`, installs the
 * pinned `pre-commit==4.7.0` from the local wheelhouse with `--no-index
 * --find-links`, proves the binary runs with `--version`, and wraps the chain
 * so any failure prints {@link PRE_COMMIT_INSTALL_FAILURE_MESSAGE} and exits
 * with the failing status.
 *
 * @param {{ sourceDir?: string, prefix?: string, python?: string }} [options]
 */
export function buildPreCommitInstallCommand({
  sourceDir = `${CONTAINER_WORKDIR}/${PRE_COMMIT_ASSET_DIR}`,
  prefix = `${CONTAINER_FIXED_ENV.HOME}/.local`,
  python = '/usr/bin/python3',
} = {}) {
  assertNonEmptyString('sourceDir', sourceDir);
  assertNonEmptyString('prefix', prefix);
  assertNonEmptyString('python', python);
  if (!posix.isAbsolute(sourceDir)) {
    throw new TypeError(
      `buildPreCommitInstallCommand sourceDir must be an absolute container ` +
        `path, received "${sourceDir}".`,
    );
  }
  if (!posix.isAbsolute(prefix)) {
    throw new TypeError(
      `buildPreCommitInstallCommand prefix must be an absolute container ` +
        `path, received "${prefix}".`,
    );
  }

  const getPipPath = posix.join(sourceDir, GET_PIP_FILENAME);
  const wheelhousePath = posix.join(sourceDir, WHEELHOUSE_DIRNAME);
  const preCommitBin = posix.join(prefix, 'bin', 'pre-commit');

  const commands = [
    `${shellQuote(python)} ${shellQuote(getPipPath)} --user --break-system-packages`,
    `${shellQuote(python)} -m pip install --user --break-system-packages ` +
      `--no-index --find-links ${shellQuote(wheelhousePath)} ` +
      `pre-commit==${PRE_COMMIT_VERSION}`,
    `${shellQuote(preCommitBin)} --version`,
  ];

  return (
    `{ ${commands.join(' && ')}; } || { status=$?; ` +
    `printf "%s\\n" ${shellQuote(PRE_COMMIT_INSTALL_FAILURE_MESSAGE)} >&2; ` +
    'exit "$status"; }'
  );
}
